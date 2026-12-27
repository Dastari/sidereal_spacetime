"""Packaging publishes only allowlisted runtime assets and never internal documents."""
from pathlib import Path
import json
import re
import tempfile
import unittest

from check_published import missing_files
from prepare_app import (
    DASHBOARD_ONLY_MANIFESTS,
    DASHBOARD_ONLY_RUNTIME,
    PUBLISHED_RUNTIME,
    ROOT,
    check_references,
    drop_unused_crew_models,
    prepare,
    published_runtime_entries,
    superseded_crew_files,
)

ASSET_LITERAL = re.compile(r'["\'`](/assets/[^"\'`\s]+)')


def write(root: Path, name: str, text: str | None = None) -> None:
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(name if text is None else text)


def seed_runtime(root: Path) -> None:
    """Every allowlisted entry must exist; a missing one is a broken build, not a skip."""
    for name in ("packages/content/src/ship-components.v1.json",
                 "packages/render/src/prefab-ship/orbital-kit.json",
                 "assets/source/ship-kit/orbital-r001/orbital.kit.gz",
                 "packages/render/src/prefab-ship/cabin-kit.json",
                 "assets/source/ship-kit/cabin-r001/cabin.kit.gz"):
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.symlink_to(ROOT / name)
    write(root, "assets/runtime/ship-study/wayfarer-authored-r001/manifest.json", '{"pieces":[]}')
    for entry in PUBLISHED_RUNTIME + DASHBOARD_ONLY_RUNTIME:
        path = root / "assets/runtime" / entry
        if entry.endswith((".glb", ".json")):
            write(root, f"assets/runtime/{entry}")
        else:
            path.mkdir(parents=True, exist_ok=True)
    write(
        root,
        "packages/content/src/construction-complex-visuals.json",
        json.dumps({"parts": [{"url": "/assets/construction/complex-preview-r000/complex-r005/part-q1.glb"}]}),
    )
    write(root, "assets/runtime/construction/complex-preview-r000/complex-r005/part-q1.glb")
    write(
        root,
        "packages/content/src/construction-inset-visuals.json",
        json.dumps({"parts": [{"url": "/assets/construction/inset250-r000/convex-r004/part-q1.glb"}]}),
    )
    write(root, "assets/runtime/construction/inset250-r000/convex-r004/part-q1.glb")


class PrepareAppTests(unittest.TestCase):
    def test_live_wayfarer_bundle_is_published_without_neighboring_studies(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            selected = "ship-study/wayfarer-authored-r001"
            for name in (f"{selected}/glb/props/crate.glb", f"{selected}/rcs.md.glb",
                         "ship-study/wayfarer-dorsal-r001/glb/roof/skin.glb",
                         "ship-study/wayfarer-object-lighting-r001/descriptor.json",
                         "ship-study/wayfarer-object-lighting-r002/descriptor.json",
                         "ship-study/unselected-roof/roof.glb"):
                write(root, f"assets/runtime/{name}")
            prepare("client", root)
            public = root / "apps/client/public/assets"
            self.assertTrue((public / selected / "glb/props/crate.glb").is_file())
            self.assertTrue((public / selected / "rcs.md.glb").is_file())
            self.assertTrue((public / "ship-study/wayfarer-dorsal-r001/glb/roof/skin.glb").is_file())
            self.assertFalse((public / "ship-study/unselected-roof").exists())
            self.assertTrue((public / "ship-study/wayfarer-object-lighting-r002/descriptor.json").is_file())
            self.assertFalse((public / "ship-study/wayfarer-object-lighting-r001").exists())

    def test_only_allowlisted_help_and_runtime_survive(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            for name in ("assets/runtime/assembly/parts.glb",
                         "docs/public/shipyard.md", "docs/handoffs/private.md",
                         "reference/legacy.md", "PIVOT.md"):
                write(root, name)
            for app in ("client", "dashboard"):
                for destination in ("public", "dist"):
                    for name in ("docs/old.md", "reference/private.txt", "help/stale.md", "PIVOT.md"):
                        write(root, f"apps/{app}/{destination}/{name}", "old internal content")
                prepare(app, root)
                public = root / "apps" / app / "public"
                # Retired (unlisted) assembly assets reach neither app.
                self.assertFalse((public / "assets/assembly/parts.glb").exists())
                for destination in ("public", "dist"):
                    output = root / "apps" / app / destination
                    for name in ("docs", "reference", "PIVOT.md", "help/stale.md"):
                        self.assertFalse((output / name).exists(), str(output / name))
                self.assertEqual((public / "help/shipyard.md").exists(), app == "dashboard")
                # Construction preview kits (`inset250-v1`, #759) publish with dashboard only.
                for preview in (
                    "assets/construction/complex-preview-r000/complex-r005/part-q1.glb",
                    "assets/construction/inset250-r000/convex-r004/part-q1.glb",
                ):
                    self.assertEqual((public / preview).is_file(), app == "dashboard", f"{app}: {preview}")
            self.assertTrue((root / "docs/handoffs/private.md").exists())
            self.assertTrue((root / "reference/legacy.md").exists())

    def test_unlisted_runtime_packages_and_review_renders_stay_private(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            for name in ("assets/runtime/wayfarer.glb",
                         "assets/runtime/ship-objects/airlock-r001/unreleased.glb",
                         "assets/runtime/construction/boundary-r004/kit.glb",
                         "assets/runtime/construction/complex-preview-r000/join.glb",
                         "assets/runtime/wayfarer-rebuild-r002/hull.glb",
                         "assets/runtime/crew/looks/captain.png",
                         "assets/runtime/crew/looks/views/captain-front.png",
                         "assets/runtime/crew/browser-walk.png",
                         "assets/runtime/crew/study-v2-r001/crew-body.glb",
                         "assets/runtime/crew/study-v2-r002/crew-body.glb",
                         "assets/runtime/crew/study-v2-r003/crew-body.glb",
                         "assets/runtime/equipment/equipment-review.glb",
                         "assets/runtime/equipment/contact-sheet.png",
                         "assets/runtime/equipment/icons/contact-sheet.png",
                         "assets/runtime/equipment/carbine.glb"):
                write(root, name)
            # A previously published file that is no longer listed must disappear.
            write(root, "apps/client/public/assets/stale/old.glb")
            prepare("client", root)
            assets = root / "apps/client/public/assets"
            for published in ("construction/boundary-r004/kit.glb",
                              "ship-objects/airlock-r001/eva-propellant.glb",
                              "crew/study-v2-r003/crew-body.glb",
                              "crew/looks/captain.png", "equipment/carbine.glb"):
                self.assertTrue((assets / published).is_file(), published)
            for private in ("wayfarer.glb", "construction/complex-preview-r000/join.glb", "wayfarer-rebuild-r002",
                            "ship-objects/airlock-r001/unreleased.glb",
                            "crew/looks/views", "crew/browser-walk.png",
                            "crew/study-v2-r001", "crew/study-v2-r002", "equipment/equipment-review.glb",
                            "equipment/contact-sheet.png", "equipment/icons/contact-sheet.png", "stale"):
                self.assertFalse((assets / private).exists(), private)

    def test_published_manifest_may_not_reference_unpublished_assets(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            write(root, "assets/runtime/assembly/floor-manifest.json",
                  json.dumps({"parts": [{"url": "/assets/assembly/floor/kit.glb?revision=r001"},
                                        {"url": "/assets/construction/complex-preview-r000/join.glb"}]}))
            write(root, "assets/runtime/assembly/floor/kit.glb")
            write(root, "assets/runtime/construction/complex-preview-r000/join.glb")
            write(root, "docs/public/shipyard.md")
            with self.assertRaises(RuntimeError) as failure:
                prepare("dashboard", root)
            self.assertIn("complex-preview-r000/join.glb", str(failure.exception))
            self.assertNotIn("kit.glb", str(failure.exception))

    def test_preparing_one_app_does_not_modify_other_app(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            other = root / "apps/dashboard/public/docs/untouched.md"
            other.parent.mkdir(parents=True)
            other.write_text("sibling")
            prepare("client", root)
            self.assertEqual(other.read_text(), "sibling")

    def test_missing_allowlisted_entry_fails_the_build(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            (root / "assets/runtime/construction/floor-finishes").rmdir()
            with self.assertRaises(FileNotFoundError):
                prepare("client", root)

    def test_shared_celestials_are_exact_and_do_not_require_the_sibling_app(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            for name in ("reviewed-planets", "reviewed-stars", "map-snapshots"):
                source = root / "assets/reviewed-celestials" / name / "revision/asset.bin"
                source.parent.mkdir(parents=True)
                source.write_bytes(bytes(range(256)))
                stale = root / "apps/client/public" / name / "old.bin"
                stale.parent.mkdir(parents=True)
                stale.write_text("stale")
            prepare("client", root)
            self.assertFalse((root / "apps/dashboard").exists())
            for name in ("reviewed-planets", "reviewed-stars", "map-snapshots"):
                output = root / "apps/client/public" / name
                self.assertFalse((output / "old.bin").exists())
                self.assertEqual((output / "revision/asset.bin").read_bytes(), bytes(range(256)))

    def test_invalid_app_cannot_choose_an_arbitrary_destination(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(ValueError):
                prepare("../../docs", Path(folder))

    def test_repository_allowlist_covers_every_asset_path_in_app_source(self):
        """Literal `/assets/...` paths in shipped code must resolve inside the published tree."""
        runtime = ROOT / "assets/runtime"
        if not runtime.is_dir():
            self.skipTest("runtime assets not exported in this checkout")
        for entry in PUBLISHED_RUNTIME:
            self.assertTrue((runtime / entry).exists(), f"allowlisted entry missing: {entry}")
        dashboard_entries = published_runtime_entries("dashboard", ROOT)
        native_pins = {
            m["path"]
            for m in json.loads((ROOT / "assets/ci/native-inputs-r001.json").read_text())["members"]
        }
        for manifest_rel in DASHBOARD_ONLY_MANIFESTS:
            self.assertTrue((ROOT / manifest_rel).is_file(), f"missing manifest: {manifest_rel}")
        for entry in set(dashboard_entries) - set(PUBLISHED_RUNTIME):
            self.assertTrue(
                (runtime / entry).exists() or f"assets/runtime/{entry}" in native_pins,
                f"dashboard manifest entry missing from runtime and native-inputs pin: {entry}",
            )
        # The client build writes this one itself, so it is not in the published tree.
        built = re.search(r'GAME_FILES = "assets/([^"]+)"',
                          (ROOT / "scripts/game-files.ts").read_text()).group(1)
        unresolved = set()
        for base, allowed in (
            ("apps/client/src", PUBLISHED_RUNTIME),
            ("apps/dashboard/src", dashboard_entries),
            ("packages", dashboard_entries),
        ):
            for source in (ROOT / base).rglob("*.ts*"):
                if ".test." in source.name or "node_modules" in source.parts:
                    continue
                for match in ASSET_LITERAL.finditer(source.read_text(errors="ignore")):
                    url = match.group(1)
                    if "${" in url:
                        continue
                    relative = url.split("?")[0].split("#")[0][len("/assets/"):]
                    if relative == built:
                        continue
                    if not any(relative == e or relative.startswith(e.rstrip("/") + "/") or
                               relative.rstrip("/") == e for e in allowed):
                        unresolved.add(f"{source.relative_to(ROOT)}: {url}")
                    elif not (runtime / relative).exists() and f"assets/runtime/{relative}" not in native_pins:
                        unresolved.add(f"{source.relative_to(ROOT)}: {url} (missing)")
        self.assertEqual(unresolved, set())

    def test_repository_published_manifests_resolve(self):
        runtime = ROOT / "assets/runtime"
        if not runtime.is_dir():
            self.skipTest("runtime assets not exported in this checkout")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "assets").symlink_to(ROOT / "assets")
            (root / "packages").symlink_to(ROOT / "packages")
            (root / "docs/public").mkdir(parents=True)
            (root / "docs/public/shipyard.md").write_text("help")
            prepare("client", root)
            public = root / "apps/client/public/assets"
            check_references(public)
            self.assertFalse((public / "construction/complex-preview-r000").exists())
            self.assertFalse((public / "construction/inset250-r000").exists())
            # Exact-copy construction GLBs stay out of the client release (#759),
            # while the unique room GLBs and canonical kits stay published.
            for duplicate in (
                "construction/pressure-room-r006/wall.glb",
                "construction/pressure-room-r006/floor.glb",
                "construction/pressure-room-r006/roof.glb",
                "construction/pressure-room-r006/door.glb",
                "construction/stairs-r000-a003/stair-kit.glb",
                "construction/stairs-r000-a003/floor.glb",
                "construction/stairs-r000-a003/roof.glb",
                "construction/traversal-r000-a003/ladder-kit.glb",
                "construction/traversal-r000-a003/floor.glb",
                "construction/traversal-r000-a003/roof.glb",
            ):
                self.assertFalse((public / duplicate).exists(), duplicate)
            for unique in (
                "construction/pressure-room-r006/contact.glb",
                "construction/pressure-room-r006/gasket.glb",
                "construction/pressure-room-r006/junction.glb",
                "construction/boundary-r004/kit.glb",
                "construction/boundary-r001/kit.glb",
                "construction/roof-r001/kit.glb",
                "assembly/floor/r002/kit.glb",
            ):
                self.assertTrue((public / unique).is_file(), unique)
            manifest = json.loads((root / "packages/render/src/prefab-ship/orbital-kit.json").read_text())
            released = {manifest["surfaceSha256"]}
            fittings = {"access.passage", "access.seal"}
            for piece in ("ridge", "ramp", "clamp", "armor", "grille", "hatch", "rail",
                          "radiator", "salvage", "blower"):
                fittings.add("dorsal." + piece)
            self.assertTrue(fittings.issubset({pin["id"] for pin in manifest["pieces"]}))
            for pin in manifest["pieces"]:
                if pin["id"] in fittings or pin["id"].startswith(("module.", "drive.", "reactor.", "far.reactor.", "prop.props_", "bow.")):
                    released.add(pin["sha256"])
            cabin = json.loads((root / "packages/render/src/prefab-ship/cabin-kit.json").read_text())
            released.update(pin["sha256"] for pin in cabin["pieces"])
            for file in (root / "packages/content/src/technology-art").glob("*.json"):
                released.update(pin["sha256"] for pin in json.loads(file.read_text())["pieces"])
                self.assertFalse(list(public.rglob(file.stem + ".kit.gz")))
            self.assertEqual({p.stem for p in (public / "ship-components/fleet/plain").glob("*.bin")}, released)
            self.assertFalse(list(public.rglob("orbital.kit.gz")))
            # Replaced crew files are gone, and what replaced them is there.
            old = superseded_crew_files(ROOT)
            self.assertIn("crew/refit-r002/anim/crew-anims.glb", old)
            for file in old:
                self.assertFalse((public / file).exists(), file)
            for file in ("crew/anims-r001/anim/crew-anims.glb", "crew/refit-r002/crew-body.glb",
                         "crew/flightline-r005/parts/outfits/gloves.black-narrow.glb.pack"):
                self.assertTrue((public / file).is_file(), file)
            # The game loads the packed glove (#759), so the unpacked one stays here.
            self.assertFalse((public / "crew/refit-r002/parts/outfits/gloves.black@narrow.glb").exists())

    def test_a_missing_file_stops_the_build(self):
        with self.assertRaisesRegex(RuntimeError, "gone.glb"):
            drop_unused_crew_models({}, {"crew/packs-r001/parts/gone.glb"})
        with tempfile.TemporaryDirectory() as folder:
            dist = Path(folder)
            write(dist, "assets/there.glb")
            write(dist, "assets/game.js", 'a("/assets/there.glb?v=1");b("/assets/gone.glb");c(`/assets/${x}.glb`)')
            self.assertEqual(missing_files(dist, set()), {"/assets/gone.glb": {"assets/game.js"}})
            self.assertEqual(missing_files(dist, {"/assets/gone.glb"}), {})

    def test_repeat_prepare_syncs_in_place_without_replacing_unchanged_tree(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            seed_runtime(root)
            asteroid = root / "assets/runtime/voxels/asteroid.glb"
            asteroid.parent.mkdir(parents=True, exist_ok=True)
            asteroid.write_bytes(b"glTF\x02\x00\x00\x00" + b"A" * 1024)
            withdrawn = root / "assets/runtime/voxels/withdrawn.glb"
            withdrawn.write_bytes(b"glTF\x02\x00\x00\x00old")
            updated = root / "assets/runtime/ui/manifest.json"
            updated.parent.mkdir(parents=True, exist_ok=True)
            updated.write_text('{"rev": 1}')

            prepare("client", root)
            public_assets = root / "apps/client/public/assets"
            pub_asteroid = public_assets / "voxels/asteroid.glb"
            pub_withdrawn = public_assets / "voxels/withdrawn.glb"
            pub_updated = public_assets / "ui/manifest.json"
            assets_ino_before = public_assets.stat().st_ino
            voxels_ino_before = (public_assets / "voxels").stat().st_ino
            asteroid_stat_before = pub_asteroid.stat()

            # Stage a new helmet pack, a new icon sheet, a same-size JSON edit,
            # a leftover temp file, and withdraw an obsolete asset.
            write(root, "assets/runtime/crew/packs/helmet-r002.pack", "PACK-NEW")
            write(root, "assets/runtime/ui/icons-r002.png", "PNG-NEW")
            updated.write_text('{"rev": 2}')
            withdrawn.unlink()
            (public_assets / "voxels/.prepare-tmp-stale").write_text("leftover")

            prepare("client", root)
            self.assertEqual(public_assets.stat().st_ino, assets_ino_before)
            self.assertEqual((public_assets / "voxels").stat().st_ino, voxels_ino_before)
            self.assertEqual(pub_asteroid.stat().st_ino, asteroid_stat_before.st_ino)
            self.assertEqual(pub_asteroid.stat().st_mtime_ns, asteroid_stat_before.st_mtime_ns)
            self.assertEqual((public_assets / "crew/packs/helmet-r002.pack").read_text(), "PACK-NEW")
            self.assertEqual((public_assets / "ui/icons-r002.png").read_text(), "PNG-NEW")
            self.assertEqual(pub_updated.read_text(), '{"rev": 2}')
            self.assertFalse(pub_withdrawn.exists())
            self.assertFalse((public_assets / "voxels/.prepare-tmp-stale").exists())


if __name__ == "__main__":
    unittest.main()
