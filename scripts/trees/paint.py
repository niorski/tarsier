"""Grows and paints the watercolour trees. Everything here is generated; no outside artwork is used.

    pip install numpy scipy pillow
    python scripts/trees/paint.py public/data/trees [draft]     draft paints one direction only

Each tree is a branching model with a crown radius of 1. It is painted from above (flat.webp) and from
8 directions at 4 tilts (standing.webp). Red holds pen line, green pigment, blue how much paint covers
the paper; the map mixes the colours itself. Layout and view angles must match src/map/treeSheets.ts.
"""
import sys
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

KINDS = ('round', 'broad', 'tall', 'clump', 'palm')
HEIGHT = {'round': 2.2, 'broad': 1.5, 'tall': 3.4, 'clump': 1.2, 'palm': 3.4}  # in crown radii
VARIANTS = 3
DIRECTIONS = 8
TILTS = (12, 34, 56, 80)  # degrees above the horizon that the tree is seen from
FLAT_PX = 384
STANDING_PX = (192, 256)
REACH = 1.25  # half the width of a picture, in crown radii
SS = 3  # painted this much larger, then reduced


def noise(shape, scale, rng):
    """Smooth noise around 0 with a spread of 1"""
    n = gaussian_filter(rng.standard_normal(shape), scale, mode='wrap')
    return n / n.std()


def envelope(kind, rng, n):
    """Points where the crown has room for leaves"""
    h = HEIGHT[kind]
    p = rng.uniform(-1, 1, (n * 6, 3))
    if kind == 'round':
        p = p[(p ** 2).sum(1) < 1]
        p *= (0.95, 0.95, 0.36 * h)
        p[:, 2] += 0.62 * h
    elif kind == 'broad':
        keep = ((p[:, 0] ** 2 + p[:, 1] ** 2) + (p[:, 2] ** 2) < 1) & (p[:, 2] > -0.35)
        p = p[keep] * (1.0, 1.0, 0.30 * h)
        p[:, 2] += 0.70 * h
    elif kind == 'tall':
        p = p[(p ** 2).sum(1) < 1]
        p[:, :2] *= (0.86 * (1 - 0.3 * p[:, 2]))[:, None]
        p[:, 2] = p[:, 2] * 0.41 * h + 0.58 * h
    else:
        p = p[((p ** 2).sum(1) < 1) & (p[:, 2] > -0.75)]
        p[:, 2] = p[:, 2] * 0.5 * h + 0.48 * h
    # Uneven: a few hollows, so that the outline is not a perfect shape
    for _ in range(3 if kind == 'broad' else 5):
        away = rng.standard_normal(3)
        away /= np.linalg.norm(away)
        hollow = away * (1.0, 1.0, 0.4 * h) * rng.uniform(0.8, 1.05) + (0, 0, 0.6 * h)
        p = p[np.linalg.norm(p - hollow, axis=1) > rng.uniform(0.18, 0.34)]
    return p[:n]


def grow(kind, rng):
    """Branches that reach for the free space in the crown: nodes, parents, thickness"""
    h, step = HEIGHT[kind], 0.065
    goals = envelope(kind, rng, 1500)
    stems = 4 if kind == 'clump' else 1
    nodes, parent = [], []
    for s in range(stems):
        a = 2 * np.pi * (s + rng.uniform(0, 0.6)) / stems
        lean = np.array([np.cos(a), np.sin(a), 0]) * (0.5 if stems > 1 else 0.08)
        top = goals[:, 2].min() + (0.05 if kind != 'broad' else -0.1)
        at, last = np.array([lean[0] * 0.15, lean[1] * 0.15, 0.0]), -1
        while at[2] < max(top, 0.12):
            nodes.append(at.copy()), parent.append(last)
            last = len(nodes) - 1
            at = at + np.array([*(lean[:2] + rng.normal(0, 0.12, 2)), 1.0]) * step
    alive = np.ones(len(goals), bool)
    for _ in range(90):
        if not alive.any():
            break
        tree = cKDTree(np.array(nodes))
        dist, near = tree.query(goals[alive])
        alive[np.flatnonzero(alive)[dist < 0.11]] = False
        pull = {}
        live = goals[alive]
        if not len(live):
            break
        dist, near = tree.query(live)
        ok = dist < 1.6
        for g, n in zip(live[ok], near[ok]):
            pull.setdefault(n, []).append((g - nodes[n]) / np.linalg.norm(g - nodes[n]))
        added = 0
        for n, v in pull.items():
            d = np.mean(v, 0) + rng.normal(0, 0.12, 3) + (0, 0, 0.08)
            new = nodes[n] + step * d / np.linalg.norm(d)
            if tree.query(new)[0] > 0.02:
                nodes.append(new), parent.append(n)
                added += 1
        if not added:
            break
    nodes, parent = np.array(nodes), np.array(parent)
    load = np.zeros(len(nodes))
    children = np.bincount(parent[parent >= 0], minlength=len(nodes))
    load[children == 0] = 1
    for i in range(len(nodes) - 1, -1, -1):
        if parent[i] >= 0:
            load[parent[i]] += load[i]
    return nodes, parent, load ** 0.45, children == 0


def pads(nodes, tips, kind, rng):
    """Clusters of leaves at the ends of the branches: centre, size"""
    ends = nodes[tips]
    left, out = np.ones(len(ends), bool), []
    size = {'round': 0.17, 'broad': 0.165, 'tall': 0.165, 'clump': 0.17}[kind]
    for i in rng.permutation(len(ends)):
        if left[i]:
            close = np.linalg.norm(ends - ends[i], axis=1) < size * 0.95
            out.append((*ends[close & left].mean(0), size * rng.uniform(0.7, 1.15)))
            left &= ~close
    return np.array(out)


def palm(rng):
    """Trunk, and fronds as lists of points"""
    h = HEIGHT['palm']
    lean = np.clip(rng.normal(0, 0.12, 2), -0.07, 0.07)
    t = np.linspace(0, 1, 24)[:, None]
    trunk = np.hstack([lean * t ** 1.8 * 1.4, t * h * 0.84])
    top, fronds = trunk[-1], []
    for k in range(17):
        a = 2 * np.pi * (k + rng.uniform(-0.3, 0.3)) / 17 * 1.0 + (k % 2) * 0.12
        lift = rng.uniform(-0.2, 1.1)
        s = np.linspace(0, 1, 26)
        reach = rng.uniform(0.86, 1.08)
        bend = rng.normal(0, 0.25)
        r = reach * np.sin(s * np.pi / 2 * 1.02)
        z = 0.55 * lift * s - (0.45 + 0.35 * max(lift, 0)) * s ** 2.2
        fronds.append(np.stack([top[0] + r * np.cos(a + bend * s), top[1] + r * np.sin(a + bend * s), top[2] + z], 1))
    return trunk, fronds


class Sheet:
    """One picture being painted. Points are (across, up, towards the eye) in crown radii."""

    def __init__(self, width, height, low, high, rng):
        self.w, self.h, self.rng = width * SS, height * SS, rng
        self.low, self.high = low, high
        self.kx, self.ky = self.w / (2 * REACH), self.h / (high - low)
        shape = (self.h, self.w)
        self.ink, self.pigment, self.cover = (np.zeros(shape, np.float32) for _ in range(3))
        self.grain = 0.6 * noise(shape, 1.3 * SS / 3, rng) + 0.4 * noise(shape, 5, rng)
        self.pool = noise(shape, 0.055 * self.kx, rng)

    def px(self, p):
        return np.stack([(p[..., 0] + REACH) * self.kx, (self.high - p[..., 1]) * self.ky], -1)

    def wash(self, outlines, strength):
        """One brush mark: soft uneven inside, darker where the paint pooled at its edge"""
        shapes = [self.px(o) for o in (outlines if isinstance(outlines, list) else [outlines])]
        q = np.vstack(shapes)
        margin = int(0.09 * self.kx)
        x0, y0 = np.maximum(np.floor(q.min(0)).astype(int) - margin, 0)
        x1, y1 = np.minimum(np.ceil(q.max(0)).astype(int) + margin, (self.w, self.h))
        if x1 - x0 < 3 or y1 - y0 < 3:
            return
        im = Image.new('L', (x1 - x0, y1 - y0))
        draw = ImageDraw.Draw(im)
        for one in shapes:
            draw.polygon([tuple(v) for v in one - (x0, y0)], fill=255)
        m = np.asarray(im, np.float32) / 255
        at = np.s_[y0:y1, x0:x1]
        # Dry-brush: the paper shows where the grain is high
        inside = gaussian_filter(m, 0.03 * self.kx)
        m = gaussian_filter(m, 0.8) * np.clip(1.25 - 0.16 * np.maximum(self.grain[at] - 0.9, 0) * 6 * (1.25 - inside), 0, 1)
        edge = np.clip(m * (1.0 - inside) * 1.9, 0, 1)
        d = strength * m * np.clip(0.62 + 0.13 * self.pool[at] + 0.07 * self.grain[at] + 0.55 * edge, 0.1, 1.2)
        self.pigment[at] = 1 - (1 - self.pigment[at]) * (1 - np.clip(d, 0, 0.95))
        self.cover[at] = 1 - (1 - self.cover[at]) * (1 - m)
        self.ink[at] *= 1 - 0.36 * m  # paint laid over a line dulls it

    def line(self, points, widths, strength):
        """A pen stroke with a slight tremble"""
        q = self.px(points)
        n = len(q)
        if n < 2:
            return
        im = Image.new('L', (self.w, self.h))
        draw = ImageDraw.Draw(im)
        for i in range(n - 1):
            w = max(1, int(round(widths[min(i, len(widths) - 1)] * self.kx * self.rng.uniform(0.85, 1.15))))
            draw.line([tuple(q[i]), tuple(q[i + 1])], fill=255, width=w)
            if w > 3:
                draw.ellipse([q[i + 1][0] - w / 2, q[i + 1][1] - w / 2, q[i + 1][0] + w / 2, q[i + 1][1] + w / 2], fill=255)
        self.ink = np.maximum(self.ink, np.asarray(im, np.float32) / 255 * strength)

    def result(self):
        out = [np.clip(c, 0, 1) for c in (self.ink * np.clip(1 + 0.08 * self.grain, 0.7, 1), self.pigment, self.cover)]
        im = Image.fromarray((np.stack(out, -1) * 255).round().astype(np.uint8))
        return im.resize((self.w // SS, self.h // SS), Image.LANCZOS)


def leafy(centre, size, squash, rng):
    """Outline of a leaf cluster: lobed and never the same twice"""
    n = 88
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    r = 1 + sum(rng.normal(0, s) * np.cos(k * a + rng.uniform(0, 6.3)) for k, s in ((2, 0.12), (3, 0.12), (5, 0.09), (8, 0.07), (13, 0.06)))
    r *= 1 + 0.10 * np.abs(np.sin(a * rng.integers(5, 8) + rng.uniform(0, 6)))
    return np.stack([centre[0] + size * r * np.cos(a), centre[1] + size * squash * r * np.sin(a)], 1)


MODELS = {}


def model(kind, variant):
    if (kind, variant) not in MODELS:
        rng = np.random.default_rng([KINDS.index(kind), variant, 11])
        if kind == 'palm':
            MODELS[kind, variant] = palm(rng)
        else:
            nodes, parent, thick, tips = grow(kind, rng)
            MODELS[kind, variant] = nodes, parent, thick, pads(nodes, tips, kind, rng)
    return MODELS[kind, variant]


def look(p, direction, tilt):
    """Model points to (across, up, towards the eye)"""
    a, e = direction, np.radians(tilt)
    x = p[..., 0] * np.cos(a) - p[..., 1] * np.sin(a)
    y = p[..., 0] * np.sin(a) + p[..., 1] * np.cos(a)  # away from the eye
    return np.stack([x, y * np.sin(e) + p[..., 2] * np.cos(e), p[..., 2] * np.sin(e) - y * np.cos(e)], -1)


def frame(kind, tilt):
    """Lowest and highest point of a picture; the same sums are in the shader"""
    e = np.radians(tilt)
    return -REACH * np.sin(e) - 0.06, HEIGHT[kind] * np.cos(e) + (REACH - 0.1) * np.sin(e) + 0.1


def paint(job):
    kind, variant, direction, tilt, width, height = job
    rng = np.random.default_rng([KINDS.index(kind), variant, 5])  # the same marks from every side
    low, high = (-REACH, REACH) if tilt == 90 else frame(kind, tilt)
    sheet = Sheet(width, height, low, high, rng)
    a = 2 * np.pi * direction / DIRECTIONS
    flat = tilt == 90
    if kind == 'palm':
        trunk, fronds = model(kind, variant)
        if flat:  # drawn around its own centre
            shift = np.array([*trunk[-1][:2], 0])
            trunk, fronds = trunk - shift, [f - shift for f in fronds]
        t = look(trunk, a, tilt)
        if not flat:
            for side in (-1, 1):
                sheet.line(t[:, :2] + np.array([side * 0.035, 0]), [0.014], 0.9)
            for i in range(1, 23, 1):
                c = t[i, :2]
                sheet.line(np.array([c + (-0.035, 0), c + (0.02, -0.012)]), [0.008], 0.55)
        order = sorted(range(len(fronds)), key=lambda i: look(fronds[i], a, tilt)[:, 2].mean())
        for i in order:
            f = look(fronds[i], a, tilt)[:, :2]
            local = np.random.default_rng([variant, i, 3])
            d = np.gradient(f, axis=0)
            side = np.stack([-d[:, 1], d[:, 0]], 1) / (np.linalg.norm(d, axis=1)[:, None] + 1e-6)
            along = d / (np.linalg.norm(d, axis=1)[:, None] + 1e-6)
            s = np.linspace(0, 1, len(f))[:, None]
            wide = 0.24 * np.sin(np.pi * np.clip(s * 0.9 + 0.08, 0, 1)) ** 0.6
            for sgn in (-1, 1):  # each half of the frond is one brush mark: a comb of narrow leaflets
                leaflets = []
                for u in np.linspace(1.2, len(f) - 1.01, 25):
                    k, m = int(u), u - int(u)
                    root, w = f[k] * (1 - m) + f[k + 1] * m, wide[k] * local.uniform(0.82, 1.12)
                    out = side[k] * sgn * 0.82 + along[k] * (0.62 + 0.5 * u / len(f))
                    out = out / np.linalg.norm(out)
                    thick = np.array([-out[1], out[0]]) * 0.0135
                    leaflets.append(np.array([root - thick, root + out * w * 0.5 - thick * 1.15, root + out * w, root + out * w * 0.5 + thick * 1.15, root + thick]))
                sheet.wash(leaflets, (0.36 if sgn < 0 else 0.6) * local.uniform(0.85, 1.15))
            sheet.line(f, [0.012], 0.85)
        return job, sheet.result()

    nodes, parent, thick, clumps = model(kind, variant)
    p = look(nodes, a, tilt)
    # Pen: the whole branching first
    height = clumps[:, 2] / HEIGHT[kind] * 2 - 1
    unit = 0.0050 if flat else 0.0056
    has = parent >= 0
    scale = unit * thick
    order = np.argsort(p[:, 2])
    im = Image.new('L', (sheet.w, sheet.h))
    draw = ImageDraw.Draw(im)
    q = sheet.px(p[:, :2] + rng.normal(0, 0.004, (len(p), 2)))
    for i in order:
        if has[i]:
            w = max(1, int(round(scale[i] * sheet.kx)))
            shade = int(255 * np.clip(0.62 + 0.10 * thick[i], 0.6, 1))
            draw.line([tuple(q[parent[i]]), tuple(q[i])], fill=shade, width=w)
            if w > 3:
                draw.ellipse([q[i][0] - w / 2, q[i][1] - w / 2, q[i][0] + w / 2, q[i][1] + w / 2], fill=shade)
    sheet.ink = np.asarray(im, np.float32).copy() / 255

    c = look(clumps[:, :3], a, tilt)
    middle = look(np.array([0, 0, HEIGHT[kind] * 0.6]), a, tilt)
    depth = c[:, 2] - middle[2]
    squash = 0.62 + 0.38 * np.sin(np.radians(tilt))
    # Gaps come in groups: a slow wave through the crown says where leaves are thin
    waves = np.random.default_rng([KINDS.index(kind), variant, 9])
    gap = sum(np.sin(clumps[:, :3] @ waves.normal(0, 3.2, 3) + waves.uniform(0, 6.3)) for _ in range(4)) / 1.4
    # From the front: skip a cluster that would only darken what is already painted there
    chosen = []
    crowd = {'round': 0.80, 'broad': 0.86, 'tall': 0.80, 'clump': 0.88}[kind]
    for i in np.argsort(-depth):
        near = [np.hypot(*((c[i, :2] - c[j, :2]) / (1, squash))) for j in chosen]
        if sum(d < crowd * clumps[i, 3] for d in near) == 0 and gap[i] < 0.95:
            chosen.append(i)
    for i in chosen[::-1]:
        local = np.random.default_rng([variant, i, 7])
        size = clumps[i, 3] * (0.76 if flat else 0.78)
        front = np.clip(0.5 + 0.55 * depth[i], 0, 1)
        outline = leafy(c[i, :2], size, squash, local)
        sheet.wash(outline, 0.24 + 0.30 * local.random() + (0 if flat else -0.10 * height[i]))
        # A second, smaller mark on the shaded side while the first is still damp
        low_side = c[i, :2] + size * np.array([0.22, -0.26])
        sheet.wash(leafy(low_side, size * 0.5, squash, local), 0.34)
        # A few leaves that came off the brush
        for _ in range(4):
            t, r = local.uniform(0, 6.3), size * local.uniform(0.95, 1.4)
            sheet.wash(leafy(c[i, :2] + r * np.array([np.cos(t), squash * np.sin(t)]), size * local.uniform(0.09, 0.17), 0.8, local), 0.5)
        # Leaf flecks from the tip of the brush
        for _ in range(3):
            at = c[i, :2] + local.normal(0, 0.55 * size, 2)
            sheet.wash(leafy(at, size * local.uniform(0.12, 0.2), 0.7, local), 0.3)
        # Loose pen marks along part of the edge
        if front > 0.35:
            n, start = len(outline), local.integers(0, 88)
            for k in range(2):
                part = (start + 41 * k + np.arange(local.integers(12, 26))) % n
                sheet.line(outline[part] + local.normal(0, 0.006, 2), [0.0075], 0.40 + 0.30 * front)
    return job, sheet.result()


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    flat = [(k, v, 0, 90, FLAT_PX, FLAT_PX) for v in range(VARIANTS) for k in KINDS]
    standing = [(k, 0, d, t, *STANDING_PX) for k in KINDS for t in TILTS for d in range(DIRECTIONS)]
    if len(sys.argv) > 2 and sys.argv[2] == 'draft':
        standing = [j for j in standing if j[2] == 0]
    with Pool(4) as pool:
        done = dict(pool.map(paint, flat + standing, chunksize=1))
    sheet = Image.new('RGB', (FLAT_PX * len(KINDS), FLAT_PX * VARIANTS))
    for k, v, d, t, w, h in flat:
        sheet.paste(done[k, v, d, t, w, h], (KINDS.index(k) * w, v * h))
    sheet.save(out / 'flat.webp', quality=82, method=6)
    w, h = STANDING_PX
    sheet = Image.new('RGB', (w * 2 * DIRECTIONS, h * len(KINDS) * len(TILTS) // 2))
    for k, v, d, t, _, _ in standing:
        row = KINDS.index(k) * len(TILTS) + TILTS.index(t)
        sheet.paste(done[k, v, d, t, w, h], ((d + DIRECTIONS * (row % 2)) * w, row // 2 * h))
    sheet.save(out / 'standing.webp', quality=74, method=6)
    for f in ('flat', 'standing'):
        im = np.asarray(Image.open(out / f'{f}.webp').convert('RGB'))
        print(f, im.shape, (out / f'{f}.webp').stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    main()
