"""Builds the UmSpec home page site into _site/ for GitHub Pages.

The privacy page is generated from PRIVACY.md, so the published policy always matches the one in the repository.
Only the Markdown that PRIVACY.md uses is supported: headings, paragraphs, bullet lists, **bold**, `code` and links.
"""
import html
import os
import re
import shutil
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def inline(text):
    text = html.escape(text, quote=False)
    text = re.sub(r'`([^`]+)`', r'<code>\1</code>', text)
    text = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', text)
    return re.sub(r'\[([^\]]+)\]\((https?://[^)\s]+)\)', lambda m: '<a href="%s">%s</a>' % (html.escape(m.group(2)), m.group(1)), text)


def markdown_to_html(source):
    out, paragraph, items = [], [], []

    def flush():
        if paragraph:
            out.append('<p>%s</p>' % inline(' '.join(paragraph)))
            paragraph.clear()
        if items:
            out.append('<ul>%s</ul>' % ''.join('<li>%s</li>' % inline(item) for item in items))
            items.clear()

    for line in source.splitlines():
        stripped = line.strip()
        heading = re.match(r'^(#{1,3})\s+(.*)$', stripped)
        if not stripped:
            flush()
        elif heading:
            flush()
            level = len(heading.group(1))
            out.append('<h%d>%s</h%d>' % (level, inline(heading.group(2)), level))
        elif stripped.startswith('- '):
            if paragraph:
                flush()
            items.append(stripped[2:])
        elif items and line.startswith('  '):
            items[-1] += ' ' + stripped
        else:
            if items:
                flush()
            paragraph.append(stripped)
    flush()
    return '\n'.join(out)


PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Privacy Policy · UmSpec</title>
  <link rel="icon" href="icon128.png">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="top">
    <a class="brand" href="./"><img src="icon128.png" alt="" width="32" height="32"><span>UmSpec</span></a>
    <nav><a href="./">Home</a><a href="https://github.com/Chee613/UmSpec">Source code</a></nav>
  </header>
  <main class="doc">
%s
  </main>
  <footer>
    <p>UmSpec is an independent student project. It is not an official Universiti Malaya service and is not endorsed by Universiti Malaya.</p>
    <p><a href="./">Home</a> · <a href="https://github.com/Chee613/UmSpec/issues">Contact</a> · <a href="https://github.com/Chee613/UmSpec">Source code</a></p>
  </footer>
</body>
</html>
"""


def build(out_dir):
    if os.path.exists(out_dir):
        shutil.rmtree(out_dir)
    shutil.copytree(os.path.join(BASE, 'site'), out_dir)
    shutil.copy2(os.path.join(BASE, 'icons', 'icon128.png'), os.path.join(out_dir, 'icon128.png'))
    with open(os.path.join(BASE, 'PRIVACY.md'), encoding='utf-8') as handle:
        body = markdown_to_html(handle.read())
    with open(os.path.join(out_dir, 'privacy.html'), 'w', encoding='utf-8', newline='\n') as handle:
        handle.write(PAGE % body)
    print('Built', out_dir)


if __name__ == '__main__':
    build(sys.argv[1] if len(sys.argv) > 1 else os.path.join(BASE, '_site'))
