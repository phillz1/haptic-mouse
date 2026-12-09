"""Run with python3 tests/test_maze_multiplayer.py."""
from pathlib import Path
from queue import Queue
from types import SimpleNamespace
from unittest.mock import patch
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "web"))
from mouse_input import MouseInput
from server import ADDRESS, BoardConnection, Demo


class FakeLink:
    buzz_supported = freeze_supported = True

    def __init__(self, device):
        self.events = Queue()
        self.events.put(("line", "HAPTIC_MOUSE 1"))
        self.commands = []

    def set_duty(self, duty, buzz=0):
        self.commands.append(("drive", duty, buzz))

    def maze_effect(self, effect, duty=0):
        self.commands.append((effect, duty))

    def click(self):
        self.commands.append(("click",))
        return True

    def terrain_click(self):
        self.commands.append(("terrain click",))

    def stop(self):
        self.commands.append(("disconnect",))


class MultiplayerTests(unittest.TestCase):
    def test_two_player_launch_url_serves_the_maze(self):
        handler = object.__new__(Demo)
        handler.headers = {"Host": ADDRESS}
        handler.path = "/demos/maze/?players=2"
        handler.reply = lambda data, kind: (data, kind)
        data, kind = handler.do_GET()
        self.assertIn(b"<title>Haptic Maze", data)
        self.assertTrue(kind.startswith("text/html"))

    def test_serial_commands_are_routed_to_distinct_boards(self):
        state = SimpleNamespace(boards=[BoardConnection(), BoardConnection()], mouse_input=MouseInput())
        handler = object.__new__(Demo)
        handler.server = state
        handler.json_reply = lambda data: data
        handler.send_error = lambda code, *args: code

        def post(path):
            handler.path = path
            return handler.handle_control()

        ports = [SimpleNamespace(device=name) for name in ("first", "second")]
        with patch("server.SerialLink", FakeLink), patch("server.list_ports.comports", return_value=ports):
            post("/connect/first")
            self.assertEqual(post("/players/2/connect/first"), 409)
            post("/players/2/connect/second")
            self.assertTrue(post("/maze/status")["ready"])
            self.assertTrue(post("/players/2/status")["ready"])
            post("/players/1/drive/12/5")
            post("/players/2/drive/0/100")
            self.assertEqual(post("/players/2/drive/0/101"), 400)
            self.assertEqual(post("/players/2/drive/25/100"), 400)
            post("/players/2/freeze/45")
            post("/maze/zap")
            post("/players/2/click")
            post("/maze/stop")
            post("/players/2/stop")
            post("/drive/50")  # Friction Pad still uses the primary board.
            post("/terrain/drive/18/55")
            post("/players/1/terrain/drive/14/0")
            post("/players/2/terrain/drive/40/90")
            post("/players/2/terrain/click")
            post("/players/2/terrain/stop")
            self.assertEqual(state.boards[0].link.commands, [
                ("drive", 12, 5), ("zap", 0), ("stop", 0), ("drive", 50, 0),
                ("drive", 18, 55), ("drive", 14, 0),
            ])
            self.assertEqual(state.boards[1].link.commands, [
                ("drive", 0, 100), ("freeze", 45), ("click",), ("stop", 0),
                ("drive", 40, 90), ("terrain click",), ("stop", 0),
            ])
            second = state.boards[1].link
            self.assertFalse(post("/players/2/disconnect")["ready"])
            self.assertFalse(post("/players/2/status")["selectPort"])
            second.events.put(("closed", None))
            self.assertTrue(post("/players/2/status")["selectPort"])
            self.assertTrue(post("/maze/status")["ready"])

    def test_shared_pairing_is_distinct_and_available_to_game_input(self):
        reader = MouseInput()
        state = SimpleNamespace(mouse_input=reader)
        handler = object.__new__(Demo)
        handler.server = state
        handler.json_reply = lambda data: data
        handler.send_error = lambda code, *args: code

        def post(path):
            handler.path = path
            return handler.handle_control()

        for device in ("1", "2"):
            reader._receive({"device": device, "name": "Identical model"})
        with patch("mouse_input.monotonic", return_value=1):
            self.assertIsNone(post("/players/input/arm")["click"])
            reader._receive({"input": "1", "kind": "click", "value": 1})
            self.assertEqual(post("/players/input/click")["click"], "1")
            self.assertEqual(post("/players/1/mouse/1")["players"], ["Identical model", None])
            self.assertEqual(post("/players/2/mouse/1"), 409)
            self.assertEqual(post("/players/2/mouse/missing"), 400)
            self.assertEqual(post("/players/2/mouse/2")["players"], ["Identical model"] * 2)
            self.assertEqual(post("/players/input/reset")["players"], ["1", "2"])
            reader._receive({"input": "1", "kind": "x", "value": 4})
            reader._receive({"input": "2", "kind": "y", "value": -5})
            reader._receive({"input": "1", "kind": "x", "value": 3})
            self.assertEqual(post("/players/input")["motion"], [[7, 0], [0, -5]])
            self.assertEqual(post("/players/input")["motion"], [None, None])
            reader._receive({"input": "1", "kind": "y", "value": 4})
        with patch("mouse_input.monotonic", return_value=2):
            self.assertEqual(post("/players/input")["motion"], [None, None])
            reader._receive({"removed": "1"})
            reader._receive({"input": "1", "kind": "x", "value": 5})
            packet = post("/players/input")
            self.assertEqual(packet["players"], [None, "2"])
            self.assertEqual(packet["motion"], [None, None])


if __name__ == "__main__":
    unittest.main()
