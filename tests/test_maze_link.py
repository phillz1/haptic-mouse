"""Run with python3 tests/test_maze_link.py (requires pyserial)."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "web"))
from haptic_link import SerialLink


class SimulatedUSB:
    """Drive the real serial worker with a deterministic clock and fake board."""
    def __init__(self, caps):
        with patch("haptic_link.Thread.start"):
            self.link = SerialLink("test")
        self.now = 1.0
        self.writes = []
        self.pending = b""
        self.caps = caps

    def write(self, data):
        self.writes.append((self.now, data.strip()))
        if data == b"@CAPS\n" and self.caps:
            self.pending = b"CAPS FREEZE\nCAPS BUZZ\n"

    def read(self, size):
        data, self.pending = self.pending, b""
        return data

    def run(self, schedule):
        events = iter(schedule)
        upcoming = next(events, None)

        def advance(seconds):
            nonlocal upcoming
            self.now += seconds
            while upcoming and self.now >= 1 + upcoming[0]:
                upcoming[1](self.link)
                upcoming = next(events, None)
            if self.now >= 3.2:
                self.link.stop()

        with patch("haptic_link.time.monotonic", lambda: self.now), patch.object(self.link._stop, "wait", advance):
            self.link._session(self)
        return self.writes


class MazeLinkTests(unittest.TestCase):
    def test_capability_and_timed_hold(self):
        for caps in (True, False):
            with self.subTest(caps=caps):
                board = SimulatedUSB(caps)
                writes = board.run([
                    (.05, lambda link: link.set_duty(15)),
                    (.10, lambda link: link.maze_effect("freeze", 45)),
                    (.22, lambda link: link.set_duty(8)),
                    (1.62, lambda link: link.set_duty(8)),
                ])
                self.assertEqual(board.link.freeze_supported, caps)
                self.assertIn(b"@F 15", [cmd for _,cmd in writes])
                self.assertEqual(sum(cmd == b"@FREEZE 45" for _, cmd in writes), int(caps))
                if caps:
                    self.assertFalse(any(1.11<t<2.60 and cmd.startswith(b"@F ") for t,cmd in writes))
                self.assertTrue(any(t>=2.62 and cmd==b"@F 8" for t,cmd in writes))

    def test_proximity_stream_and_watchdog(self):
        for caps in (True, False):
            board = SimulatedUSB(caps)
            writes = board.run([
                (.05, lambda link: link.set_duty(0, 12)),
                (.15, lambda link: link.set_duty(0, 45)),
                (.25, lambda link: link.set_duty(0, 18)),
            ])
            levels = [cmd for _, cmd in writes if cmd.startswith(b"@V ")]
            if caps:
                self.assertGreater(levels.count(b"@V 12"), 1)
                self.assertIn(b"@V 45", levels)
                self.assertIn(b"@V 18", levels)
                self.assertEqual(levels[-1], b"@V 0")
            else:
                self.assertFalse(levels)

    def test_zap_spacing_and_cancel(self):
        for cancel in (True, False):
            schedule=[(.05, lambda link: link.maze_effect("zap"))]
            if cancel:
                schedule.append((.15, lambda link: link.maze_effect("stop")))
            writes=SimulatedUSB(False).run(schedule)
            clicks=[t for t,cmd in writes if cmd==b"@CLICK"]
            self.assertEqual(len(clicks), 1 if cancel else 3)
            for a,b in zip(clicks,clicks[1:]):
                self.assertAlmostEqual(b-a,.15,delta=.01)
            if cancel:
                self.assertEqual(writes[-1][1], b"@STOP")

    def test_swap_releases_freeze(self):
        writes=SimulatedUSB(True).run([
            (.1, lambda link: link.maze_effect("freeze", 45)),
            (.2, lambda link: link.maze_effect("stop")),
        ])
        hold=next(t for t,cmd in writes if cmd==b"@FREEZE 45")
        stop=next(t for t,cmd in writes if cmd==b"@STOP")
        self.assertLess(stop-hold,.12)


class TerrainLinkTests(unittest.TestCase):
    def test_rapid_cues_do_not_leave_a_backlog(self):
        writes = SimulatedUSB(False).run([
            (.05, SerialLink.terrain_click),
            (.06, SerialLink.terrain_click),
            (.07, SerialLink.terrain_click),
            (.08, SerialLink.terrain_click),
            (.18, SerialLink.terrain_click),
            (.19, SerialLink.terrain_click),
        ])
        clicks = [t for t, cmd in writes if cmd == b"@CLICK"]
        self.assertEqual(len(clicks), 2)
        self.assertAlmostEqual(clicks[0], 1.05, delta=.01)
        self.assertAlmostEqual(clicks[1], 1.18, delta=.01)

    def test_stale_cue_is_discarded_even_when_ready(self):
        board = SimulatedUSB(False)

        def stall_after_cue(link):
            link.terrain_click()
            board.now += .05

        writes = board.run([(.05, stall_after_cue), (.18, SerialLink.terrain_click)])
        clicks = [t for t, cmd in writes if cmd == b"@CLICK"]
        self.assertEqual(len(clicks), 1)
        self.assertAlmostEqual(clicks[0], 1.18, delta=.01)


if __name__ == "__main__":
    unittest.main()
