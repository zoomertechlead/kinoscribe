# Build the eval set from HF parquet shards (google/fleurs, hf-audio/open-asr-leaderboard).
# usage: python make_dataset.py <dir with parquet files> <out data dir>   (needs pyarrow soundfile soxr numpy)
import soxr, pyarrow.parquet as pq, soundfile as sf, numpy as np, io, json, random, sys, os, re, collections
D, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
items = []
def load(b):
    a, sr = sf.read(io.BytesIO(b), dtype='float32')
    if a.ndim > 1: a = a.mean(1)
    if sr != 16000: a = soxr.resample(a, sr, 16000).astype('float32')
    return a
def take(fname, setname, lang, n, textcol, maxdur=30.0):
    t = pq.read_table(f'{D}/{fname}')
    rows = list(range(t.num_rows)); random.Random(1234).shuffle(rows)
    k = 0
    for r in rows:
        row = t.slice(r, 1).to_pylist()[0]
        a = load(row['audio']['bytes'])
        if len(a)/16000 > maxdur or not row[textcol].strip(): continue
        name = f'{setname}_{k:02d}'
        a.astype('<f4').tofile(f'{OUT}/{name}.f32')
        items.append(dict(id=name, set=setname, lang=lang, ref=row[textcol], dur=len(a)/16000))
        k += 1
        if k == n: break
take('ls_other.parquet', 'librispeech-other', 'en', 30, 'text')
take('earnings22.parquet', 'earnings22', 'en', 30, 'text')
take('ami.parquet', 'ami', 'en', 30, 'text')
for c, l in [('en_us','en'),('es_419','es'),('de_de','de'),('fr_fr','fr')]:
    take(f'fleurs_{c}.parquet', f'fleurs-{l}', l, 25, 'raw_transcription')
# long-form: consecutive earnings22 segments from one call, ~5 min
t = pq.read_table(f'{D}/earnings22.parquet', columns=['id','text','audio_length_s'])
calls = collections.defaultdict(list)
for i, (id_, d) in enumerate(zip(t['id'].to_pylist(), t['audio_length_s'].to_pylist())):
    c, s = id_.split('/'); calls[c].append((int(s.split('.')[0]), i))
best = max(calls, key=lambda c: len(calls[c]))
segs = sorted(calls[best])
full = pq.read_table(f'{D}/earnings22.parquet')
audio, refs, tot = [], [], 0
for s, i in segs:
    row = full.slice(i,1).to_pylist()[0]
    a = load(row['audio']['bytes']); audio.append(a); audio.append(np.zeros(4000, 'float32')); refs.append(row['text']); tot += len(a)/16000
    if tot > 300: break
a = np.concatenate(audio)
a.astype('<f4').tofile(f'{OUT}/longform_00.f32')
long = dict(id='longform_00', set='longform-earnings22', lang='en', ref=' '.join(refs), dur=len(a)/16000, note=f'call {best}, {len(refs)} consecutive-id segments joined with 0.25s gaps')
json.dump(dict(items=items, longform=[long]), open(f'{OUT}/manifest.json','w'), indent=1, ensure_ascii=False)
print(len(items), sum(x['dur'] for x in items)/60, 'min;', long['dur'], long['note'])
