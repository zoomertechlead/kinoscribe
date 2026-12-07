""" usage: python requant_decoder.py <cohere onnx dir> <out dir>   (needs onnx onnxruntime numpy)
"""
# Build decoder variants: MatMulNBits (4-bit) -> fp32 MatMul, and -> int8 dynamic-quant MatMul.
import onnx, numpy as np, sys, os, shutil
from onnx import numpy_helper, helper
src, outdir = sys.argv[1], sys.argv[2]
m = onnx.load(f'{src}/decoder/model.onnx')
g = m.graph
init = {i.name: i for i in g.initializer}
new_nodes, drop = [], set()
for n in g.node:
    if n.op_type != 'MatMulNBits':
        new_nodes.append(n); continue
    a = {x.name: helper.get_attribute_value(x) for x in n.attribute}
    K, N, bits, bs = a['K'], a['N'], a['bits'], a['block_size']
    assert bits == 4
    q = numpy_helper.to_array(init[n.input[1]])           # [N, n_blocks, bs/2] uint8
    sc = numpy_helper.to_array(init[n.input[2]]).reshape(N, -1).astype(np.float32)  # [N, n_blocks]
    zp = None
    if len(n.input) > 3 and n.input[3]:
        zp = numpy_helper.to_array(init[n.input[3]])
    lo, hi = (q & 0x0F).astype(np.int8), (q >> 4).astype(np.int8)
    vals = np.stack([lo, hi], -1).reshape(N, q.shape[1], bs)  # low nibble first
    z = 8 if zp is None else None
    assert zp is None, 'symmetric expected'
    w = (vals.astype(np.float32) - 8) * sc[:, :, None]
    w = w.reshape(N, -1)[:, :K]                                # [N, K]
    wname = n.input[1] + '_deq'
    g.initializer.append(numpy_helper.from_array(w.T.copy(), wname))  # [K, N]
    drop.update(x for x in n.input[1:] if x)
    mm_out = n.output[0] if len(n.input) < 6 or not n.input[5] else n.output[0] + '_nobias'
    new_nodes.append(helper.make_node('MatMul', [n.input[0], wname], [mm_out], name=n.name + '_deq'))
    if mm_out != n.output[0]:
        new_nodes.append(helper.make_node('Add', [mm_out, n.input[5]], [n.output[0]]))
        drop.discard(n.input[5])
del g.node[:]
g.node.extend(new_nodes)
keep = [i for i in g.initializer if i.name not in drop]
del g.initializer[:]
g.initializer.extend(keep)
os.makedirs(f'{outdir}/fp32/decoder', exist_ok=True)
onnx.save(m, f'{outdir}/fp32/decoder/model.onnx', save_as_external_data=True, all_tensors_to_one_file=True, location='model.onnx.data', size_threshold=1024)
print('fp32 saved')
from onnxruntime.quantization import quantize_dynamic, QuantType
os.makedirs(f'{outdir}/int8/decoder', exist_ok=True)
quantize_dynamic(f'{outdir}/fp32/decoder/model.onnx', f'{outdir}/int8/decoder/model.onnx', weight_type=QuantType.QUInt8, op_types_to_quantize=['MatMul'], per_channel=False, use_external_data_format=True, extra_options={'MatMulConstBOnly': True})
# rename the external data file to match the loader's expected name
print(os.listdir(f'{outdir}/int8/decoder'))
