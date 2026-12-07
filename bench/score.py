"""Score bench results: corpus WER per set (Whisper normalizers, as the Open ASR Leaderboard uses) and speed.
usage: python score.py <results_dir> [model ...]   -> prints a markdown table and writes summary.json
"""
import json, sys, os, collections
import jiwer
from whisper_normalizer.english import EnglishTextNormalizer
from whisper_normalizer.basic import BasicTextNormalizer

en_norm, basic_norm = EnglishTextNormalizer(), BasicTextNormalizer()
def norm(t, lang):
    return (en_norm if lang == 'en' else basic_norm)(t)

d = sys.argv[1]
models = sys.argv[2:] or sorted(f[:-5] for f in os.listdir(d) if f.endswith('.json') and f != 'summary.json')
summary = {}
for m in models:
    r = json.load(open(f'{d}/{m}.json'))
    if 'error' in r:
        print(m, 'ERROR', r['error'][:200]); continue
    by = collections.defaultdict(list)
    for x in r['results']:
        by[x['set']].append(x)
    s = {'loadMs': r['loadMs'], 'ort': r['ort'], 'sets': {}}
    for setname, xs in by.items():
        refs = [norm(x['ref'], x['lang']) for x in xs]
        hyps = [norm(x['hyp'], x['lang']) for x in xs]
        keep = [i for i, t in enumerate(refs) if t.strip()]
        o = jiwer.process_words([refs[i] for i in keep], [hyps[i] or '<empty>' for i in keep])
        dur = sum(x['dur'] for x in xs); ms = sum(x['ms'] for x in xs)
        s['sets'][setname] = dict(n=len(xs), wer=100 * o.wer, sub=o.substitutions, dele=o.deletions, ins=o.insertions,
                                  audio_s=dur, proc_s=ms / 1000, rtfx=dur / (ms / 1000))
    summary[m] = s
json.dump(summary, open(f'{d}/summary.json', 'w'), indent=1)

sets = sorted({k for s in summary.values() for k in s['sets']})
print('| set | ' + ' | '.join(summary) + ' |')
print('|---|' + '---:|' * len(summary))
for st in sets:
    print(f'| {st} WER % | ' + ' | '.join(f"{s['sets'][st]['wer']:.2f}" if st in s['sets'] else '–' for s in summary.values()) + ' |')
for st in sets:
    print(f'| {st} RTFx | ' + ' | '.join(f"{s['sets'][st]['rtfx']:.1f}" if st in s['sets'] else '–' for s in summary.values()) + ' |')
print('| load s | ' + ' | '.join(f"{s['loadMs']/1000:.1f}" for s in summary.values()) + ' |')
