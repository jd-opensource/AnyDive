"""Refresh contributor tables in the root README and its translations."""

import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
START = "<!-- contributors:start -->"
END = "<!-- contributors:end -->"
COLUMNS = 8


def contributors():
    result = subprocess.check_output(
        [
            "gh", "api", "--paginate",
            "repos/jd-opensource/AnyDive/contributors?per_page=100",
            "--jq", '.[] | select(.type == "User") | .login',
        ],
        text=True,
    )
    users = list(dict.fromkeys(result.splitlines()))
    if not users or not all(re.fullmatch(r"[A-Za-z0-9-]+", user) for user in users):
        raise ValueError("Empty or invalid contributor list. READMEs left unchanged.")
    return users


def render_table(users):
    lines = ["<table>"]
    for offset in range(0, len(users), COLUMNS):
        lines.append("  <tr>")
        for user in users[offset:offset + COLUMNS]:
            url = f"https://github.com/{user}"
            lines.append(
                f'    <td align="center"><a href="{url}">'
                f'<img src="{url}.png?size=128" width="64" height="64" alt="{user}">'
                f'<br><sub><b>{user}</b></sub></a></td>'
            )
        lines.append("  </tr>")
    lines.append("</table>")
    return "\n".join(lines)


def main():
    table = render_table(contributors())
    changes = {}
    for path in (ROOT / "README.md", *sorted(ROOT.glob("README_??.md"))):
        original = path.read_text(encoding="utf-8")
        if original.count(START) != 1 or original.count(END) != 1 or original.index(END) < original.index(START):
            raise ValueError(f"Check contributor markers in {path.name}")
        before, rest = original.split(START)
        _, after = rest.split(END)
        updated = f"{before}{START}\n{table}\n{END}{after}"
        if updated != original:
            changes[path] = updated
    for path, updated in changes.items():
        path.write_text(updated, encoding="utf-8")


if __name__ == "__main__":
    main()
