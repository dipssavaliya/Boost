"""Speech to text with Whisper (faster-whisper), on this server. Audio never leaves Boost."""

import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

from ..config import get_settings
from ..errors import AppError

log = logging.getLogger("boost.speech")


class SpeechUnavailable(AppError):
    def __init__(self, message: str = "Speech to text isn't available on this server right now."):
        super().__init__(503, "speech_unavailable", message)


class NoSpeech(AppError):
    def __init__(self):
        super().__init__(
            422,
            "no_speech",
            "We couldn't hear any speech in this file. It may be the wrong file, or the microphone was muted.",
        )


class UnreadableAudio(AppError):
    def __init__(self):
        super().__init__(
            422, "unreadable", "We couldn't open this file as a recording. Try MP3, M4A, WAV, MP4 or WebM."
        )


@dataclass
class Segment:
    start: float
    end: float
    text: str


@dataclass
class Transcript:
    segments: list[Segment]
    duration: float
    language: str | None
    # Set when the work was paused: the point in the recording (in seconds) to carry on from.
    stopped_at: float | None = None


_model = None
_lock = threading.Lock()


def _load():
    global _model
    if _model is not None:
        return _model
    settings = get_settings()
    if settings.speech_engine != "whisper":
        raise SpeechUnavailable("Speech to text is turned off on this server.")
    try:
        from faster_whisper import BatchedInferencePipeline, WhisperModel
    except ImportError as exc:
        if "Application Control" in str(exc) or "DLL load failed" in str(exc):
            log.warning(
                "Windows blocked a speech engine file (%s). Turn off Smart App Control in Windows Security, "
                "then run  python scripts/dev.py setup  again.",
                exc,
            )
        else:
            log.warning("faster-whisper is not installed. Install api/requirements-speech.txt to turn on speech.")
        raise SpeechUnavailable() from exc
    with _lock:
        if _model is None:
            log.info("Loading Whisper model '%s' (first time can take a minute)", settings.speech_model)
            started = time.monotonic()
            options = {
                "device": settings.speech_device,
                "compute_type": settings.speech_compute,
                "download_root": settings.speech_model_dir or None,
            }
            try:
                # Use the copy already on this computer first, so a slow or blocked internet connection
                # can't hold up speech to text. Download only when there is no copy yet.
                try:
                    model = WhisperModel(settings.speech_model, local_files_only=True, **options)
                except Exception:
                    log.info("Whisper model '%s' isn't here yet. Downloading it once.", settings.speech_model)
                    model = WhisperModel(settings.speech_model, **options)
            except Exception as exc:  # model missing and no way to download it, or a bad SPEECH_* value
                log.exception("Whisper model '%s' could not be loaded", settings.speech_model)
                raise SpeechUnavailable() from exc
            _model = (model, BatchedInferencePipeline(model=model))
            log.info("Whisper model '%s' ready in %.1f s", settings.speech_model, time.monotonic() - started)
    return _model


def available() -> bool:
    settings = get_settings()
    if settings.speech_engine != "whisper":
        return False
    try:
        import faster_whisper  # noqa: F401
    except ImportError:
        return False
    return True


def transcribe(
    path: str,
    on_progress: Callable[[int], None] | None = None,
    batched: bool = True,
    on_start: Callable[[float], None] | None = None,
    start_at: float = 0.0,
    keep_going: Callable[[], bool] | None = None,
) -> Transcript:
    """Turns a recording into text. Silent parts are skipped. Reports the length first, then progress 0 to 100.

    start_at carries on from that many seconds into the recording (after a pause). When keep_going
    says no, it stops after the piece it is on and returns what it has, with stopped_at set.
    """
    model, pipeline = _load()
    from .audio import RATE, NotAudio, decode

    began = time.monotonic()
    try:
        audio = decode(path)
    except NotAudio as exc:
        log.info("Could not read the recording: %s", exc)
        raise UnreadableAudio() from exc
    out: list[Segment] = []
    last = -1
    duration = len(audio) / RATE
    if on_start:
        on_start(duration)
    start_at = min(max(0.0, start_at), duration)
    rest = audio[int(start_at * RATE) :] if start_at else audio
    reached = start_at
    stopped = False
    try:
        if start_at and len(rest) < RATE // 2:  # paused right at the end: nothing left to write out
            segments, info = [], None
        elif batched:
            segments, info = pipeline.transcribe(rest, batch_size=8, vad_filter=True)
        else:
            segments, info = model.transcribe(rest, vad_filter=True)
        for seg in segments:
            text = seg.text.strip()
            reached = start_at + float(seg.end)
            if text:
                out.append(Segment(start_at + float(seg.start), reached, text))
            if on_progress and duration:
                pct = min(99, int(reached / duration * 100))
                if pct >= last + 5:
                    last = pct
                    on_progress(pct)
            if keep_going and not keep_going():
                stopped = True
                break
    except Exception as exc:  # the recording was fine; something went wrong in speech to text itself
        log.exception("Speech to text failed")
        raise SpeechUnavailable("Speech to text didn't work this time. Please try again in a minute.") from exc
    log.info("Speech to text: %.1f s of sound written out in %.1f s", duration - start_at, time.monotonic() - began)
    if stopped:
        return Transcript(out, duration, getattr(info, "language", None), stopped_at=round(reached, 2))
    if not out and not start_at:
        raise NoSpeech()
    if on_progress:
        on_progress(100)
    return Transcript(out, duration, getattr(info, "language", None))


def paragraphs(segments: list[Segment], pause: float = 1.6, max_chars: int = 450) -> list[dict]:
    """Groups Whisper's short pieces into readable paragraphs at pauses."""
    out: list[dict] = []
    current: list[Segment] = []

    def flush():
        if current:
            out.append(
                {
                    "id": f"p{len(out)}",
                    "start": round(current[0].start, 1),
                    "end": round(current[-1].end, 1),
                    "text": " ".join(s.text for s in current).strip(),
                    "speaker": None,
                    "tone": None,
                }
            )
            current.clear()

    for seg in segments:
        if current:
            gap = seg.start - current[-1].end
            size = sum(len(s.text) for s in current)
            ends_sentence = current[-1].text.rstrip().endswith((".", "?", "!"))
            if gap >= pause or (size >= max_chars and ends_sentence):
                flush()
        current.append(seg)
    flush()
    return out
