"""Freeze 45 simple-random rows from each complete published benchmark release."""
import hashlib
import json
import pathlib
import random
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'tmp/benchmark-20261210')
seed = 20261210
sample_size = 45
ns = {'x': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
files = ['MedicationQA.xlsx', 'medicine_questions.json', 'drug_interaction_qa.json', 'medicine_recommend_qa.json']
with zipfile.ZipFile(root / files[0]) as sheet:
    strings = [''.join(cell.itertext()) for cell in ET.fromstring(sheet.read('xl/sharedStrings.xml'))]
    rows = ET.fromstring(sheet.read('xl/worksheets/sheet1.xml')).findall('.//x:row', ns)
    medication = []
    for row in rows[1:]:
        values = {}
        for cell in row:
            value = cell.find('x:v', ns)
            if value is not None and value.text is not None:
                values[re.match(r'[A-Z]+', cell.attrib['r'])[0]] = strings[int(value.text)] if cell.attrib.get('t') == 's' else value.text
        if values.get('A', '').strip():
            medication.append({'id': f'MQA-{row.attrib["r"]}', 'dataset': 'MedicationQA', 'category': values.get('C', ''),
                'question': values['A'], 'focus': values.get('B', ''), 'reference': values.get('D', ''),
                'section': values.get('E', ''), 'url': values.get('F', '')})

chidrug = []
for filename in files[1:]:
    for line_number, line in enumerate((root / filename).read_text().splitlines(), 1):
        if not line.strip():
            continue
        row = json.loads(line)
        if 'id' in row:
            category = row['id'].rsplit('_', 1)[0]
            question = row['question'].split('\n(A)', 1)[0]
            chidrug.append({'id': 'CH-' + row['id'], 'dataset': 'ChiDrug', 'category': category,
                'question': question, 'original': row['instruction'], 'gold': row['answer'], 'reference': row['source'],
                'sourceFile': filename, 'line': line_number})
        else:
            category = '药物相互作用推断' if filename.startswith('drug_') else '个体药品推荐'
            # Keep the released input, including any case details or task framing.
            chidrug.append({'id': f'CH-{filename}-{line_number}', 'dataset': 'ChiDrug', 'category': category,
                'question': row['input'], 'gold': row['target'], 'reference': '', 'sourceFile': filename, 'line': line_number})

rng = random.Random(seed)
sample = [r for pool in (medication, chidrug) for r in rng.sample(pool, sample_size)]
rng.shuffle(sample)
assert len({r['id'] for r in sample}) == len(sample) == 90
(root / 'sample.local.json').write_text(json.dumps(sample, ensure_ascii=False, indent=2))
manifest = {'seed': seed, 'algorithm': 'Python Mersenne Twister, sample without replacement independently within each full release, then shuffle pairs',
    'population': {'MedicationQA': len(medication), 'ChiDrug': len(chidrug)},
    'sourceHashes': {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in files},
    'sample': [{k: r[k] for k in ('id', 'dataset', 'category')} for r in sample]}
(root / 'sample-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'population': manifest['population'], 'seed': seed, 'sample': len(sample)}, ensure_ascii=False))
