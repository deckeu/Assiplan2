#!/usr/bin/env python3
"""Write web/<name>.json: where each frame sits in web/<name>.mp4, for the smooth player used on iPhone.
Run after replacing an MP4: python3 scripts/index-clip.py full upload
The MP4 needs a constant frame rate and no B-frames (ffmpeg -bf 0). The sound goes in web/<name>.m4a."""
import base64, json, subprocess, sys
for name in sys.argv[1:]:
    path = f'web/{name}.mp4'
    info = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_packets', '-show_streams', '-of', 'json', path]))
    s, packets = info['streams'][0], info['packets']
    assert s['has_b_frames'] == 0, 'encode with -bf 0'
    num, den = map(int, s['r_frame_rate'].split('/')); fps = num / den
    for i, p in enumerate(packets): assert abs(float(p['pts_time']) - float(packets[0]['pts_time']) - i / fps) < 0.6 / fps, 'frame rate is not constant'
    data = open(path, 'rb').read(); at = data.index(b'avcC')
    avcc = data[at + 4: at - 4 + int.from_bytes(data[at - 4:at], 'big')]
    out = dict(codec='avc1.' + avcc[1:4].hex(), config=base64.b64encode(avcc).decode(), width=s['width'], height=s['height'], fps=fps,
               frames=[[int(p['pos']), int(p['size']), int('K' in p['flags'])] for p in packets])
    json.dump(out, open(f'web/{name}.json', 'w'), separators=(',', ':'))
    print(name, out['codec'], fps, len(packets), 'frames,', sum(f[2] for f in out['frames']), 'key frames')
