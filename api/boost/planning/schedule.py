"""Lays out a day: fixed blocks stay where they are, everything else flows around them.

Times are minutes since midnight. Pure functions, so they're easy to test.
"""

from dataclasses import dataclass, field


@dataclass
class Item:
    key: str  # plan item id, or task id for fixed blocks
    kind: str  # "task" | "break" | "event"
    minutes: int
    task_id: str | None = None
    label: str | None = None
    fixed_start: int | None = None  # set for timed tasks and calendar events
    begun: bool = False  # done, or its timer has started: it keeps its place; only work not begun moves to "now"
    actual: bool = False  # placed where it really happened (worked time, a running timer), not a set time


@dataclass
class Block:
    key: str
    kind: str  # "task" | "break" | "event" | "rest" | "gap"
    start: int
    end: int
    task_id: str | None = None
    label: str | None = None
    fixed: bool = False
    after_finish: bool = False

    @property
    def minutes(self) -> int:
        return self.end - self.start


@dataclass
class Layout:
    blocks: list[Block] = field(default_factory=list)
    work_minutes: int = 0
    break_minutes: int = 0
    window_minutes: int = 0
    free_minutes: int = 0
    level: str = "comfortable"  # comfortable | full | too_much
    ends_at: int = 0


def _overlaps(start: int, end: int, block: Block) -> bool:
    return start < block.end and end > block.start


def lay_out(
    items: list[Item],
    start: int,
    finish: int,
    buffer: int = 5,
    rest_every: int = 0,
    rest_minutes: int = 10,
    now: int | None = None,
) -> Layout:
    """`now` (today, on screen): work not begun yet never starts before this minute."""
    fixed = sorted(
        (
            Block(i.key, i.kind, i.fixed_start, i.fixed_start + i.minutes, i.task_id, i.label, fixed=not i.actual)
            for i in items
            if i.fixed_start is not None
        ),
        key=lambda b: b.start,
    )
    flowing = [i for i in items if i.fixed_start is None]
    if now is not None:
        flowing = [i for i in flowing if i.begun] + [i for i in flowing if not i.begun]
    placed: list[Block] = []
    cursor = start
    worked_since_rest = 0

    def clear_of_fixed(at: int, length: int) -> int:
        moved = True
        while moved:
            moved = False
            for f in fixed:
                if _overlaps(at, at + length, f):
                    at = f.end + buffer
                    moved = True
        return at

    for item in flowing:
        if now is not None and not item.begun and cursor < now:
            cursor = now
        if rest_every and item.kind == "task" and worked_since_rest >= rest_every:
            at = clear_of_fixed(cursor, rest_minutes)
            placed.append(Block(f"rest-{at}", "rest", at, at + rest_minutes, label="Rest"))
            cursor = at + rest_minutes + buffer
            worked_since_rest = 0
        at = clear_of_fixed(cursor, item.minutes)
        placed.append(Block(item.key, item.kind, at, at + item.minutes, item.task_id, item.label))
        cursor = at + item.minutes + buffer
        worked_since_rest = worked_since_rest + item.minutes if item.kind == "task" else 0

    blocks = sorted(placed + fixed, key=lambda b: (b.start, b.end))

    # Show the short breaks between blocks, so the student can see them.
    with_gaps: list[Block] = []
    for i, block in enumerate(blocks):
        with_gaps.append(block)
        if i + 1 < len(blocks) and buffer:
            nxt = blocks[i + 1]
            gap = nxt.start - block.end
            if 0 < gap <= buffer and block.kind == "task" and nxt.kind == "task":
                with_gaps.append(Block(f"gap-{block.end}", "gap", block.end, nxt.start, label="Break"))

    for block in with_gaps:
        block.after_finish = block.end > finish

    layout = Layout(blocks=with_gaps)
    layout.work_minutes = sum(b.minutes for b in with_gaps if b.kind in ("task", "event"))
    layout.break_minutes = sum(b.minutes for b in with_gaps if b.kind in ("break", "rest", "gap"))
    layout.window_minutes = max(finish - start, 0)
    layout.free_minutes = max(layout.window_minutes - layout.work_minutes - layout.break_minutes, 0)
    layout.ends_at = max((b.end for b in with_gaps), default=start)
    if layout.window_minutes:
        share = (layout.work_minutes + layout.break_minutes) / layout.window_minutes
        layout.level = "comfortable" if share <= 0.75 else ("full" if share <= 1.0 else "too_much")
    return layout
