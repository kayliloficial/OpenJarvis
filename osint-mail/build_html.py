#!/usr/bin/env python3
"""Assemble mailscope.html, la version en un seul fichier, à partir de static/ et standalone/."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent


def build() -> str:
    def read(name: str) -> str:
        return (ROOT / name).read_text(encoding="utf-8")

    engine = read("standalone/engine.js")
    # connect-src reste large : rdap.org redirige vers le registre de chaque extension.
    csp = (
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
        "img-src data:; base-uri 'none'; form-action 'none'; connect-src https:"
    )
    assert "</script" not in engine + read("static/app.js")
    page = read("static/index.html")
    parts = {
        '<link rel="stylesheet" href="style.css">': f"<style>\n{read('static/style.css')}</style>",
        '<script src="app.js" defer></script>': "",
        '<meta charset="utf-8">': '<meta charset="utf-8">\n'
        f'<meta http-equiv="Content-Security-Policy" content="{csp}">\n'
        '<meta name="referrer" content="no-referrer">',
        'href="/"': 'href=""',
        "</body>": f"<script>\n{engine}</script>\n<script>\n{read('static/app.js')}</script>\n</body>",
    }
    for old, new in parts.items():
        assert page.count(old) == 1, old
        page = page.replace(old, new)
    return page


if __name__ == "__main__":
    (ROOT / "mailscope.html").write_text(build(), encoding="utf-8")
    print("mailscope.html créé")
