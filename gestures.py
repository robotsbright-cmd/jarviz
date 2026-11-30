"""Camera hand tracking plus the two gestures.

1. Two-hand resize: hold both hands steady for HOLD_S to arm it, then spread
   apart to enlarge or bring together to shrink the active floating window.
2. Point-to-open: point one index finger at a window for POINT_DWELL_S to open
   its file in the system's default app.

The controller only knows about a WindowManager and an on_open callback, so it
cannot reach the Jarvis core.
"""
import math

import cv2
import mediapipe as mp

PALM_ID = 9  # middle-finger base, a stable point near the palm centre
HOLD_S = 0.5  # both hands steady this long before resizing starts
STEADY_TOL = 0.10  # max hand-distance change (fraction) during the hold
LOST_S = 0.3  # a hand may vanish this long before resizing stops
POINT_DWELL_S = 1.2  # how long to point at a window to open it


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _is_pointing(pts):
    """Index finger extended, other three fingers curled (hand upright)."""
    return (
        pts[8][1] < pts[6][1]
        and pts[12][1] > pts[10][1]
        and pts[16][1] > pts[14][1]
        and pts[20][1] > pts[18][1]
    )


class HandTracker:
    def __init__(self):
        self._mp_hands = mp.solutions.hands
        self._draw = mp.solutions.drawing_utils
        self._hands = self._mp_hands.Hands(
            max_num_hands=2,
            min_detection_confidence=0.6,
            min_tracking_confidence=0.6,
        )
        self._raw = []

    def detect(self, frame_bgr):
        """Return a list of hands; each hand is 21 (x, y) pixel points."""
        h, w = frame_bgr.shape[:2]
        result = self._hands.process(cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB))
        self._raw = result.multi_hand_landmarks or []
        return [[(p.x * w, p.y * h) for p in lm.landmark] for lm in self._raw]

    def draw(self, frame):
        for lm in self._raw:
            self._draw.draw_landmarks(frame, lm, self._mp_hands.HAND_CONNECTIONS)


class GestureController:
    def __init__(self, window_manager, on_open):
        self.wm = window_manager
        self.on_open = on_open

        # resize state
        self.resizing = False
        self.ready_progress = 0.0
        self._ready_since = None
        self._ready_dist = None
        self._last_two_hands = 0.0
        self._target = None
        self._start_dist = 1.0
        self._base = (1.0, 1.0)

        # point-to-open state
        self.point_pos = None
        self.point_progress = 0.0
        self._dwell_win = None
        self._dwell_start = 0.0
        self._fired = False

    def update(self, hands, now):
        self._update_resize(hands, now)
        self._update_point(hands, now)

    # ---- two-hand resize -------------------------------------------------
    def _update_resize(self, hands, now):
        if len(hands) == 2:
            self._last_two_hands = now
            d = _dist(hands[0][PALM_ID], hands[1][PALM_ID])
            if not self.resizing:
                self._arm(d, now)
            else:
                scale = d / self._start_dist
                self.wm.set_scale(self._target, self._base[0], self._base[1], scale)
            return

        self._ready_since = None
        self.ready_progress = 0.0
        if self.resizing and now - self._last_two_hands > LOST_S:
            self.resizing = False
            self._target = None

    def _arm(self, d, now):
        if self.wm.active is None:
            return
        moved = (
            self._ready_dist is not None
            and abs(d - self._ready_dist) / self._ready_dist > STEADY_TOL
        )
        if self._ready_since is None or moved:
            self._ready_since = now
            self._ready_dist = d
        self.ready_progress = min(1.0, (now - self._ready_since) / HOLD_S)
        if self.ready_progress >= 1.0:
            self.resizing = True
            self._target = self.wm.active
            self._start_dist = max(d, 1.0)
            self._base = (self._target.w, self._target.h)

    # ---- point to open ---------------------------------------------------
    def _update_point(self, hands, now):
        self.point_progress = 0.0
        self.point_pos = None

        if len(hands) != 1 or not _is_pointing(hands[0]):
            self._dwell_win, self._fired = None, False
            return

        tip = hands[0][8]
        self.point_pos = (int(tip[0]), int(tip[1]))
        win = self.wm.window_at(*tip)
        if win is None:
            self._dwell_win, self._fired = None, False
            return

        if win is not self._dwell_win:
            self._dwell_win, self._dwell_start, self._fired = win, now, False
        if self._fired:
            self.point_progress = 1.0
            return

        self.point_progress = min(1.0, (now - self._dwell_start) / POINT_DWELL_S)
        if self.point_progress >= 1.0:
            self._fired = True
            self.on_open(win)

    # ---- HUD -------------------------------------------------------------
    def draw_overlay(self, frame):
        if self.resizing:
            text, color = "RESIZING: spread / bring together", (0, 255, 0)
        elif self.ready_progress > 0:
            text, color = f"HOLD STEADY {int(self.ready_progress * 100)}%", (0, 200, 255)
        else:
            text, color = "", (255, 255, 255)
        if text:
            cv2.putText(frame, text, (20, 40), cv2.FONT_HERSHEY_SIMPLEX,
                        0.8, color, 2, cv2.LINE_AA)

        if self.point_pos and self.point_progress > 0:
            sweep = int(360 * self.point_progress)
            cv2.ellipse(frame, self.point_pos, (22, 22), 0, -90, -90 + sweep,
                        (0, 255, 255), 3, cv2.LINE_AA)
