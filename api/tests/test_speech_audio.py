"""Reading recordings for speech to text: browser recordings, uploads, and files that aren't sound."""

from types import SimpleNamespace

import numpy as np
import pytest

av = pytest.importorskip("av")

from boost.speech import engine  # noqa: E402
from boost.speech.audio import RATE, NotAudio, decode  # noqa: E402


def write_tone(path, fmt: str, codec: str, rate: int = 48000, seconds: int = 2) -> None:
    out = av.open(str(path), "w", format=fmt)
    stream = out.add_stream(codec, rate=rate)
    stream.layout = "mono"
    size = stream.codec_context.frame_size or 1024
    kind = stream.codec_context.format.name
    tone = 0.3 * np.sin(2 * np.pi * 220 * np.arange(rate * seconds) / rate)
    for i in range(0, len(tone), size):
        part = tone[i : i + size]
        part = (part * 32767).astype(np.int16) if kind.startswith("s16") else part.astype(np.float32)
        frame = av.AudioFrame.from_ndarray(part.reshape(1, -1), format=kind, layout="mono")
        frame.rate = rate
        frame.pts = i
        for packet in stream.encode(frame):
            out.mux(packet)
    for packet in stream.encode(None):
        out.mux(packet)
    out.close()


@pytest.mark.parametrize(
    ("name", "fmt", "codec"),
    [
        ("voice.webm", "webm", "libopus"),
        ("voice.ogg", "ogg", "libopus"),
        ("voice.m4a", "ipod", "aac"),
        ("voice.wav", "wav", "pcm_s16le"),
    ],
)
def test_reads_browser_recordings_and_uploads(tmp_path, name, fmt, codec):
    path = tmp_path / name
    write_tone(path, fmt, codec)
    sound = decode(str(path))
    assert sound.dtype == np.float32
    assert abs(len(sound) / RATE - 2) < 0.1
    assert 0.2 < float(np.abs(sound).max()) <= 1


def test_files_that_are_not_sound(tmp_path):
    text = tmp_path / "notes.webm"
    text.write_text("not a recording")
    empty = tmp_path / "empty.webm"
    empty.write_bytes(b"")
    for path in (text, empty):
        with pytest.raises(NotAudio):
            decode(str(path))


def test_whisper_gets_the_decoded_sound(tmp_path, monkeypatch):
    path = tmp_path / "voice.webm"
    write_tone(path, "webm", "libopus")
    seen = {}

    class Model:
        def transcribe(self, audio, **options):
            seen["audio"] = audio
            info = SimpleNamespace(duration=len(audio) / RATE, language="en")
            return iter([SimpleNamespace(start=0.0, end=1.5, text=" Call the client. ")]), info

    monkeypatch.setattr(engine, "_load", lambda: (Model(), Model()))
    result = engine.transcribe(str(path), batched=False)
    assert isinstance(seen["audio"], np.ndarray)
    assert [s.text for s in result.segments] == ["Call the client."]
    assert abs(result.duration - 2) < 0.1


def test_pause_stops_after_a_piece_and_carries_on_later(tmp_path, monkeypatch):
    path = tmp_path / "voice.wav"
    write_tone(path, "wav", "pcm_s16le", seconds=4)
    lengths = []

    class Model:
        def transcribe(self, audio, **options):
            lengths.append(len(audio) / RATE)
            pieces = [
                SimpleNamespace(start=0.0, end=1.0, text=" One."),
                SimpleNamespace(start=1.0, end=2.0, text=" Two."),
            ]
            return iter(pieces), SimpleNamespace(language="en")

    monkeypatch.setattr(engine, "_load", lambda: (Model(), Model()))
    first = engine.transcribe(str(path), batched=False, keep_going=lambda: False)
    assert [s.text for s in first.segments] == ["One."] and first.stopped_at == 1.0
    rest = engine.transcribe(str(path), batched=False, start_at=first.stopped_at)
    assert abs(lengths[1] - 3) < 0.1  # only the part after the pause is written out
    assert [(s.start, s.text) for s in rest.segments] == [(1.0, "One."), (2.0, "Two.")]
    assert rest.stopped_at is None


def test_unreadable_file_and_engine_trouble_say_different_things(tmp_path, monkeypatch):
    bad = tmp_path / "x.webm"
    bad.write_text("nope")

    class Broken:
        def transcribe(self, audio, **options):
            raise RuntimeError("model failed")

    monkeypatch.setattr(engine, "_load", lambda: (Broken(), Broken()))
    with pytest.raises(engine.UnreadableAudio):
        engine.transcribe(str(bad))
    good = tmp_path / "voice.webm"
    write_tone(good, "webm", "libopus")
    with pytest.raises(engine.SpeechUnavailable):
        engine.transcribe(str(good))


def test_windows_blocking_the_speech_files_is_explained(monkeypatch, caplog):
    import builtins

    real_import = builtins.__import__

    def blocked(name, *args, **kwargs):
        if name == "faster_whisper":
            raise ImportError("DLL load failed while importing core: An Application Control policy has blocked it.")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(engine, "_model", None)
    monkeypatch.setattr(engine, "get_settings", lambda: SimpleNamespace(speech_engine="whisper"))
    monkeypatch.setattr(builtins, "__import__", blocked)
    with caplog.at_level("WARNING", logger="boost.speech"), pytest.raises(engine.SpeechUnavailable):
        engine._load()
    assert "Smart App Control" in caplog.text
