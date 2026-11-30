"""Floating windows for files and email drafts that Jarvis creates.

Only windows added through WindowManager.add() exist here, so gestures that
talk to this manager can never touch the Jarvis core.
"""
from dataclasses import dataclass
from pathlib import Path

import cv2

MIN_W, MIN_H = 180, 110
MAX_W, MAX_H = 900, 600

COLORS = {"file": (200, 120, 30), "email": (30, 150, 220)}  # BGR


@dataclass
class FloatingWindow:
    title: str
    kind: str  # "file" or "email"
    path: Path
    lines: list
    cx: float
    cy: float
    w: float = 320
    h: float = 200

    def rect(self):
        x1 = int(self.cx - self.w / 2)
        y1 = int(self.cy - self.h / 2)
        return x1, y1, int(x1 + self.w), int(y1 + self.h)

    def contains(self, x, y) -> bool:
        x1, y1, x2, y2 = self.rect()
        return x1 <= x <= x2 and y1 <= y <= y2


class WindowManager:
    def __init__(self):
        self.windows = []
        self.frame_w = 1280
        self.frame_h = 720

    def set_bounds(self, frame_w, frame_h):
        self.frame_w, self.frame_h = frame_w, frame_h

    @property
    def active(self):
        """The most recently added window."""
        return self.windows[-1] if self.windows else None

    def add(self, title, kind, path, text):
        n = len(self.windows)
        win = FloatingWindow(
            title=title,
            kind=kind,
            path=Path(path),
            lines=text.splitlines()[:30],
            cx=self.frame_w * 0.5 + (n % 5) * 45 - 90,
            cy=self.frame_h * 0.5 + (n % 5) * 35 - 70,
        )
        self.windows.append(win)
        return win

    def close_active(self):
        if self.windows:
            self.windows.pop()

    def window_at(self, x, y):
        """Topmost window under a point, or None."""
        for win in reversed(self.windows):
            if win.contains(x, y):
                return win
        return None

    def set_scale(self, win, base_w, base_h, scale):
        """Resize a window to base size * scale, clamped to sane limits."""
        max_w = min(MAX_W, self.frame_w - 20)
        max_h = min(MAX_H, self.frame_h - 20)
        s = min(scale, max_w / base_w, max_h / base_h)
        s = max(s, MIN_W / base_w, MIN_H / base_h)
        win.w, win.h = base_w * s, base_h * s

    def draw(self, frame):
        if not self.windows:
            return
        # Pass 1: translucent fills
        overlay = frame.copy()
        for win in self.windows:
            x1, y1, x2, y2 = win.rect()
            cv2.rectangle(overlay, (x1, y1), (x2, y2), (30, 30, 30), -1)
            cv2.rectangle(overlay, (x1, y1), (x2, y1 + 28), COLORS[win.kind], -1)
        cv2.addWeighted(overlay, 0.6, frame, 0.4, 0, frame)

        # Pass 2: borders and text
        for win in self.windows:
            x1, y1, x2, y2 = win.rect()
            is_active = win is self.active
            border = (0, 255, 255) if is_active else COLORS[win.kind]
            cv2.rectangle(frame, (x1, y1), (x2, y2), border, 2 if is_active else 1)

            fs = max(0.35, min(0.9, win.w / 320 * 0.5))
            line_h = int(34 * fs)
            chars = max(5, int((win.w - 20) / (20 * fs)))
            tag = "EMAIL" if win.kind == "email" else "FILE"
            cv2.putText(frame, f"{tag}: {win.title}"[:chars], (x1 + 8, y1 + 20),
                        cv2.FONT_HERSHEY_SIMPLEX, fs, (255, 255, 255), 1, cv2.LINE_AA)
            max_lines = max(1, int((win.h - 40) / line_h))
            for i, line in enumerate(win.lines[:max_lines]):
                cv2.putText(frame, line[:chars], (x1 + 8, y1 + 28 + line_h * (i + 1)),
                            cv2.FONT_HERSHEY_SIMPLEX, fs, (220, 220, 220), 1, cv2.LINE_AA)
