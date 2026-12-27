import tempfile
import unittest
import zipfile
from pathlib import Path

from preview import terrain_path


class PrivateTerrainTests(unittest.TestCase):
    def test_zip_uses_only_coordinate_suffix(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            archive = directory / "map.zip"
            with zipfile.ZipFile(archive, "w") as out:
                out.writestr("2026-12-27_18.17.25_x-2624_z14048.png", b"fixture")
            image = terrain_path(archive, directory)
            self.assertEqual(image.name, "preview_x-2624_z14048.png")
            self.assertEqual(image.read_bytes(), b"fixture")

    def test_reject_paths_extra_files_and_missing_coordinates(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            archive = directory / "map.zip"
            name = "map_x-2624_z14048.png"
            for entries in [["../"+name], ["folder\\"+name], [name, "other"], ["map.png"]]:
                with zipfile.ZipFile(archive, "w") as out:
                    for entry in entries:
                        out.writestr(entry, b"fixture")
                with self.assertRaises(ValueError):
                    terrain_path(archive, directory)

    def test_no_repository_input_or_public_png(self):
        root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(ValueError):
            terrain_path(root / "index.html", Path(tmp))
        self.assertFalse(list((root / "ncam-api/public/plots").glob("*.png")))
