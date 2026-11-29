"""参加者用・ファシリテーター用の index.html を、ローカルで開ける形にする（モックのシートで本物の Code.js を動かす）"""
import pathlib
d = pathlib.Path(__file__).resolve().parent.parent
mock = (d / '_dev' / 'gas-mock.js').read_text(encoding='utf-8')
VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">\n'

def build(app, files, fixes):
    html = (d / app / 'index.html').read_text(encoding='utf-8')
    html = html.replace("<?!= include_('Logo') ?>", (d / app / 'Logo.html').read_text(encoding='utf-8'))
    for a, b in fixes:
        assert a in html, (app, a)
        html = html.replace(a, b)
    code = ''
    for f in files:
        src = (d / app / f).read_text(encoding='utf-8')
        if f == 'Code.js' and app == 'participant':
            src = src.replace("const SPREADSHEET_ID = '';", "const SPREADSHEET_ID = 'MOCK';")
        code += f'<script>\n{src}\n</script>\n'
    html = html.replace('</head>', VIEWPORT + code + f'<script>\n{mock}\n</script>\n</head>', 1)
    assert '<?' not in html, app
    (d / '_dev' / f'preview_{app}.html').write_text(html, encoding='utf-8')

build('participant', ['Prompt.js', 'Ai.js', 'Code.js'], [
    ("const EVENT_ID = '<?= eventId ?>';", "const EVENT_ID = new URLSearchParams(location.search).get('event') || '';"),
])
build('facilitator', ['Prompt.js', 'Ai.js', 'Code.js'], [
    ("<? if (isManager) { ?>", ''), ("<? } ?>", ''),
    ("const IS_MANAGER = <?= isManager ? 'true' : 'false' ?>;", "const IS_MANAGER = !new URLSearchParams(location.search).has('as');"),
])
print('ok')
