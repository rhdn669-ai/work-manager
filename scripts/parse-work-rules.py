import io, json, re, sys

src = r'C:\Users\손성욱\.claude\jobs\6cce4d30\tmp\rules.txt'
out = r'C:\Users\손성욱\work-manager\src\data\workRules.json'

lines = io.open(src, encoding='utf-8').read().replace('\r', '').split('\n')
CH = re.compile(r'^\s*제\s*(\d+)\s*장\s*(.+?)\s*$')
APPX = re.compile(r'^\s*부\s*칙\s*$')
ART = re.compile(r'^\s*제\s*(\d+)\s*조\s*[\[［【(（]\s*([^\]］】)）]+?)\s*[\]］】)）]\s*(.*)$')
ENACT = re.compile(r'제정\s*[:：]\s*([\d.]+)')

enacted = ''
chapters = []
cur_ch = None
cur_art = None
odd = []

def squeeze(t):
    # 장 제목의 글자 사이 공백(「총 칙」「인 사 및 복 무」)을 한 칸 규칙으로
    toks = re.sub(r'\s+', ' ', t).strip().split(' ')
    # 한 글자씩 띄운 제목(「인 사 및 복 무」)은 「및」을 경계로 붙인다 → 「인사 및 복무」
    if all(len(x) == 1 for x in toks):
        out, buf = [], ''
        for x in toks:
            if x == '및':
                out += [buf, '및']
                buf = ''
            else:
                buf += x
        out.append(buf)
        return ' '.join(w for w in out if w)
    return ' '.join(toks)

for raw in lines:
    s = raw.rstrip()
    if not s.strip():
        if cur_art is not None and cur_art['lines'] and cur_art['lines'][-1] != '':
            cur_art['lines'].append('')
        continue
    if s.strip() == '<표>':
        continue
    m = ENACT.search(s)
    if m and not chapters:
        enacted = m.group(1).rstrip('.')
        continue
    if not chapters and s.strip() == '주식회사 아이오피엔':
        continue
    m = CH.match(s)
    if m:
        cur_ch = {'no': int(m.group(1)), 'title': squeeze(m.group(2)), 'articles': []}
        chapters.append(cur_ch)
        cur_art = None
        continue
    if APPX.match(s):
        cur_ch = {'no': 0, 'title': '부칙', 'appendix': True, 'articles': []}
        chapters.append(cur_ch)
        cur_art = None
        continue
    m = ART.match(s)
    if m and cur_ch is not None:
        cur_art = {'no': int(m.group(1)), 'title': m.group(2).strip(), 'lines': []}
        rest = m.group(3).strip()
        if rest:
            cur_art['lines'].append(rest)
        cur_ch['articles'].append(cur_art)
        continue
    if re.match(r'^\s*제\s*\d+\s*조', s) and not re.match(r'^\s*제\s*\d+\s*조\s*(의|에|를|및|부터|제|,|ㆍ|·)', s):
        odd.append(s)
    if cur_art is None:
        odd.append('(조 밖) ' + s)
        continue
    cur_art['lines'].append(s.strip() if not re.match(r'^\s{2,}\d+\.', s) else '  ' + s.strip())

for ch in chapters:
    for a in ch['articles']:
        while a['lines'] and a['lines'][-1] == '':
            a['lines'].pop()
        a['body'] = '\n'.join(a.pop('lines'))

data = {'title': '취업규칙', 'company': '주식회사 아이오피엔', 'enacted': enacted, 'revisions': [], 'chapters': chapters}
io.open(out, 'w', encoding='utf-8').write(json.dumps(data, ensure_ascii=False, indent=1))
n = sum(len(c['articles']) for c in chapters)
print('장', len(chapters), '조', n, '제정', enacted)
for c in chapters:
    print(' ', c['no'], c['title'], len(c['articles']), '조', c['articles'][0]['no'] if c['articles'] else '-', '~', c['articles'][-1]['no'] if c['articles'] else '-')
print('확인 필요 줄', len(odd))
for o in odd[:15]:
    print('   ', o[:90])
