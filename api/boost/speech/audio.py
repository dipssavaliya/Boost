"""Opens a recording and turns it into the sound Whisper listens to: one channel, 16,000 samples a second.

PyAV (which comes with FFmpeg built in) reads MP3, M4A, WAV, MP4 and the WebM files browsers record.
Boost does this itself instead of leaving it to faster-whisper, so a newer PyAV can't break speech to text.
"""

import gc
import io
import itertools

import av
import numpy as np

RATE = 16000


class NotAudio(Exception):
    """The file couldn't be read as sound."""


def decode(path: str) -> np.ndarray:
    """The whole recording as float32 samples between -1 and 1."""
    resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
    raw = io.BytesIO()
    try:
        with av.open(path, mode="r") as container:
            if not container.streams.audio:
                raise NotAudio("no sound in this file")
            frames = _skip_broken(container.decode(audio=0))
            for frame in _resample(_grouped(frames), resampler):
                raw.write(frame.to_ndarray().tobytes())
    except NotAudio:
        raise
    except (av.error.FFmpegError, ValueError, OSError) as exc:
        raise NotAudio(str(exc)) from exc
    finally:
        # The resampler holds on to memory until the garbage collector runs.
        del resampler
        gc.collect()
    samples = np.frombuffer(raw.getbuffer(), dtype=np.int16)
    if samples.size == 0:
        raise NotAudio("the recording is empty")
    return samples.astype(np.float32) / 32768.0


def _skip_broken(frames):
    """A damaged frame here and there shouldn't stop the whole recording."""
    iterator = iter(frames)
    while True:
        try:
            yield next(iterator)
        except StopIteration:
            return
        except av.error.InvalidDataError:
            continue


def _grouped(frames, size: int = 500_000):
    """Joins small frames into bigger blocks, which the resampler handles more reliably."""
    fifo = av.AudioFifo()
    for frame in frames:
        frame.pts = None
        fifo.write(frame)
        if fifo.samples >= size:
            yield fifo.read()
    if fifo.samples > 0:
        yield fifo.read()


def _resample(frames, resampler):
    for frame in itertools.chain(frames, [None]):  # None empties what the resampler still holds
        yield from resampler.resample(frame)
