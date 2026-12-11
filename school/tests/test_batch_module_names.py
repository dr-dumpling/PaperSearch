"""Every name a test takes through the engine's batch module is still defined there.

batch.py imports only what it uses (record 607). Browser tests run only with their switch on, so a name a test
still reached through batch (``publisher_batch.time``) failed only in a browser run, after the import had gone
(2026-12-10). This reads the tests instead: through the module under any name it is imported or kept as, in a
patch target's path, or patched with ``patch.object``.
"""
import ast
import re
import unittest
from pathlib import Path

SCHOOL = Path(__file__).resolve().parents[1]
BATCH = SCHOOL / "paper_search_school" / "engine" / "batch.py"
TEST_DIRS = [SCHOOL / "tests", SCHOOL.parent / "pro" / "school" / "tests"]  # Pro's beside it, when it is there
MODULE = "paper_search_school.engine.batch"


def defined_in_batch() -> set[str]:
    names = {"__name__", "__file__", "__package__", "__spec__", "__dict__"}
    for node in ast.parse(BATCH.read_text(encoding="utf-8")).body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(node.name)
        elif isinstance(node, ast.Assign):
            names |= {target.id for target in node.targets if isinstance(target, ast.Name)}
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
        elif isinstance(node, ast.Import):
            names |= {(alias.asname or alias.name).split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            names |= {alias.asname or alias.name for alias in node.names}
    return names


def module_names(tree: ast.AST) -> set[str]:
    """The names the batch module goes by in a test file: imported as, or kept as (``self.batch = h.batch``)."""
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "paper_search_school.engine":
            names |= {alias.asname or alias.name for alias in node.names if alias.name == "batch"}
        elif isinstance(node, ast.Import):
            names |= {alias.asname for alias in node.names if alias.name == MODULE and alias.asname}
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, (ast.Name, ast.Attribute)):
            value = node.value.id if isinstance(node.value, ast.Name) else node.value.attr
            if value in names or (isinstance(node.value, ast.Attribute) and value == "batch"):
                for target in node.targets:
                    if isinstance(target, ast.Attribute):
                        names.add(target.attr)
    return names


def locals_of(function: ast.AST) -> set[str]:
    """Names a function binds itself (its arguments, assignments, loop and with targets): not the module there."""
    bound = {arg.arg for arg in ast.walk(function.args) if isinstance(arg, ast.arg)}
    for node in ast.walk(function):
        targets = []
        if isinstance(node, ast.Assign):
            targets = node.targets
        elif isinstance(node, (ast.AnnAssign, ast.AugAssign, ast.For, ast.comprehension)):
            targets = [node.target]
        elif isinstance(node, ast.withitem) and node.optional_vars is not None:
            targets = [node.optional_vars]
        for target in targets:
            bound |= {n.id for n in ast.walk(target) if isinstance(n, ast.Name)}
    return bound


def unresolved(source: str, where: str, defined: set[str]) -> list[str]:
    tree = ast.parse(source)
    names = module_names(tree)
    found = []
    shadowed: dict[ast.AST, set[str]] = {}
    for function in ast.walk(tree):
        if isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)):
            own = locals_of(function) & names
            for node in ast.walk(function):
                shadowed.setdefault(node, set()).update(own)
    for node in ast.walk(tree):
        if isinstance(node, ast.Attribute) and not isinstance(node.ctx, ast.Store):
            owner = node.value
            name = owner.id if isinstance(owner, ast.Name) else owner.attr if isinstance(owner, ast.Attribute) else ""
            plain = isinstance(owner, ast.Name)
            if name in names and not (plain and name in shadowed.get(node, set())) and node.attr not in defined:
                found.append(f"{where}:{node.lineno} {ast.unparse(node)}")
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            for match in re.finditer(re.escape(MODULE) + r"\.(\w+)", node.value):
                if match.group(1) not in defined:
                    found.append(f"{where}:{node.lineno} '{match.group(0)}'")
        elif (isinstance(node, ast.Call) and ast.unparse(node.func).endswith("patch.object") and len(node.args) > 1
              and isinstance(node.args[1], ast.Constant) and isinstance(node.args[1].value, str)):
            owner = node.args[0]
            name = owner.id if isinstance(owner, ast.Name) else owner.attr if isinstance(owner, ast.Attribute) else ""
            plain = isinstance(owner, ast.Name)
            if name in names and not (plain and name in shadowed.get(node, set())) and node.args[1].value not in defined:
                found.append(f"{where}:{node.lineno} patch.object({ast.unparse(owner)}, {node.args[1].value!r})")
    return found


class BatchModuleNamesTests(unittest.TestCase):
    def test_every_name_taken_through_the_batch_module_is_defined_there(self):
        defined = defined_in_batch()
        found = [line for folder in TEST_DIRS if folder.is_dir()
                 for path in sorted(folder.rglob("*.py"))
                 for line in unresolved(path.read_text(encoding="utf-8"), path.name, defined)]
        self.assertEqual(found, [])

    def test_a_name_batch_no_longer_has_is_found_under_any_of_its_names(self):
        source = f'''
from paper_search_school.engine import batch as publisher_batch
from unittest.mock import patch

class T:
    def setUp(self, h):
        self.batch = h.batch
        patch.object(publisher_batch.time, "sleep")
        patch("{MODULE}.requests.get")
        patch.object(self.batch, "gone")

    def test(self):
        batch = object()  # a local of its own: not the module
        batch.time
'''
        found = unresolved(source, "fixture", {"PublisherBatchDownloader"})
        self.assertEqual(sorted(line.split(" ", 1)[1] for line in found),
                         [f"'{MODULE}.requests'", "patch.object(self.batch, 'gone')", "publisher_batch.time"])


if __name__ == "__main__":
    unittest.main()
