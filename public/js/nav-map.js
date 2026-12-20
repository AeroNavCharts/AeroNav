class NavMap {
    constructor(host, toggle) {
        this.host = host;
        this.toggle = toggle;
        this.canvas = host.querySelector('canvas');
        this.ctx = this.canvas.getContext('2d');
        this.search = host.querySelector('.navmap-search');
        this.readout = host.querySelector('.navmap-readout');
        this.view = { x: 0, y: 0, k: 0.01 };
        this.pointers = new Map();
        this.selected = null;
        this.frame = 0;
        this.points = NavMap.collect();
        this.bounds = NavMap.measure(this.points);
        this.tiles = new Map();
        this.tileIndex = null;
        this.bind();
    }

    static get WORLD() {
        return { scale: 0.15068216, ox: 7336.04, oy: 6886.34, width: 14453, height: 13800, size: 512, levels: 5, ocean: '#3b5a7e', root: '/assets/world' };
    }

    loadIndex() {
        if (this.tileIndex || this.indexLoading) return;
        this.indexLoading = true;
        fetch(`${NavMap.WORLD.root}/tiles.json`)
            .then((response) => response.json())
            .then((index) => {
                this.tileIndex = {};
                Object.entries(index).forEach(([z, names]) => { this.tileIndex[z] = new Set(names); });
                this.schedule();
            })
            .catch(() => { this.indexLoading = false; });
    }

    tile(z, tx, ty) {
        const name = `${tx}_${ty}`;
        if (!this.tileIndex || !this.tileIndex[z] || !this.tileIndex[z].has(name)) return null;
        const key = `${z}/${name}`;
        let img = this.tiles.get(key);
        if (!img) {
            img = new Image();
            img.decoding = 'async';
            img.onload = () => this.schedule();
            img.src = `${NavMap.WORLD.root}/${key}.webp`;
            this.tiles.set(key, img);
        }
        return img.complete && img.naturalWidth ? img : null;
    }

    level() {
        const w = NavMap.WORLD;
        const z = Math.floor(Math.log2(w.scale / (this.view.k * this.ratio)));
        return Math.min(w.levels, Math.max(0, z));
    }

    layer(ctx, z) {
        const w = NavMap.WORLD;
        const span = w.size * 2 ** z;
        const k = this.view.k / w.scale;
        const left = (-this.view.x / this.view.k) * w.scale + w.ox;
        const top = (-this.view.y / this.view.k) * w.scale + w.oy;
        const right = left + this.width / k;
        const bottom = top + this.height / k;
        const cols = Math.ceil(w.width / span);
        const rows = Math.ceil(w.height / span);
        for (let ty = Math.max(0, Math.floor(top / span)); ty <= Math.min(rows - 1, Math.floor(bottom / span)); ty++) {
            for (let tx = Math.max(0, Math.floor(left / span)); tx <= Math.min(cols - 1, Math.floor(right / span)); tx++) {
                const img = this.tile(z, tx, ty);
                if (!img) continue;
                const sx = (tx * span - w.ox) / w.scale * this.view.k + this.view.x;
                const sy = (ty * span - w.oy) / w.scale * this.view.k + this.view.y;
                ctx.drawImage(img, sx, sy, img.naturalWidth * 2 ** z * k, img.naturalHeight * 2 ** z * k);
            }
        }
    }

    backdrop(ctx) {
        const w = NavMap.WORLD;
        ctx.fillStyle = w.ocean;
        ctx.fillRect(0, 0, this.width, this.height);
        this.loadIndex();
        if (!this.tileIndex) return;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        const z = this.level();
        if (z < w.levels) this.layer(ctx, w.levels);
        this.layer(ctx, z);
        ctx.fillStyle = 'rgba(15, 21, 30, 0.35)';
        ctx.fillRect(0, 0, this.width, this.height);
    }

    static collect() {
        const points = [];
        Object.entries(NAV_FIXES).forEach(([name, pos]) => points.push({ name, pos, kind: 'fix' }));
        Object.entries(NAV_AIRPORTS).forEach(([name, pos]) => points.push({ name, pos, kind: 'airport' }));
        return points;
    }

    static geo(pos) {
        const lat = 41 + (46.7 - pos[1] / 3307.14286) / 60;
        const lon = pos[0] / 2469.24 / 60;
        const part = (value, pad) => {
            const abs = Math.abs(value);
            let deg = Math.floor(abs);
            let min = Math.round((abs - deg) * 600) / 10;
            if (min >= 60) {
                deg += 1;
                min = 0;
            }
            return `${String(deg).padStart(pad, '0')} ${min.toFixed(1).padStart(4, '0')}`;
        };
        return `${lat < 0 ? 'S' : 'N'}${part(lat, 2)} ${lon < 0 ? 'W' : 'E'}${part(lon, 3)}`;
    }

    static measure(points) {
        const xs = points.map((p) => p.pos[0]);
        const ys = points.map((p) => p.pos[1]);
        return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    }

    get open() {
        return !this.host.hidden;
    }

    show(on) {
        this.host.hidden = !on;
        this.host.parentElement.classList.toggle('map-mode', on);
        this.toggle.classList.toggle('active', on);
        this.toggle.setAttribute('aria-pressed', String(on));
        if (on) {
            this.resize();
            if (!this.fitted) this.fit();
            this.draw();
        }
    }

    resize() {
        const ratio = window.devicePixelRatio || 1;
        const rect = this.host.getBoundingClientRect();
        this.width = rect.width;
        this.height = rect.height;
        this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
        this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
        this.ratio = ratio;
    }

    fit() {
        if (!this.width) return;
        const pad = 60;
        const spanX = this.bounds.maxX - this.bounds.minX || 1;
        const spanY = this.bounds.maxY - this.bounds.minY || 1;
        const k = Math.min((this.width - pad * 2) / spanX, (this.height - pad * 2) / spanY);
        this.view.k = k;
        this.view.x = this.width / 2 - ((this.bounds.minX + this.bounds.maxX) / 2) * k;
        this.view.y = this.height / 2 - ((this.bounds.minY + this.bounds.maxY) / 2) * k;
        this.fitted = true;
        this.fitK = k;
        this.limit = { min: k * 0.8, max: k * 40 };
        this.schedule();
    }

    zoom(factor, cx, cy) {
        const next = Math.min(this.limit.max, Math.max(this.limit.min, this.view.k * factor));
        const ratio = next / this.view.k;
        this.view.x = cx - (cx - this.view.x) * ratio;
        this.view.y = cy - (cy - this.view.y) * ratio;
        this.view.k = next;
        this.schedule();
    }

    focus(point) {
        if (!point) return;
        this.selected = point;
        const k = Math.max(this.view.k, this.limit.min * 12);
        this.view.k = Math.min(k, this.limit.max);
        this.view.x = this.width / 2 - point.pos[0] * this.view.k;
        this.view.y = this.height / 2 - point.pos[1] * this.view.k;
        this.schedule();
    }

    project(pos) {
        return [pos[0] * this.view.k + this.view.x, pos[1] * this.view.k + this.view.y];
    }

    pick(sx, sy) {
        let best = null;
        let bestDist = 18;
        this.points.forEach((point) => {
            const [px, py] = this.project(point.pos);
            const dist = Math.hypot(px - sx, py - sy);
            if (dist < bestDist) {
                best = point;
                bestDist = dist;
            }
        });
        return best;
    }

    schedule() {
        if (this.frame || !this.open) return;
        this.frame = requestAnimationFrame(() => {
            this.frame = 0;
            this.draw();
        });
    }

    draw() {
        const ctx = this.ctx;
        ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        this.backdrop(ctx);
        this.grid(ctx);
        const taken = [];
        const free = (x, y, w, h) => {
            const box = [x, y, x + w, y + h];
            if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) return false;
            taken.push(box);
            return true;
        };
        const airports = this.points.filter((p) => p.kind === 'airport');
        const fixes = this.points.filter((p) => p.kind === 'fix');
        const labelFixes = this.view.k > (this.limit ? this.limit.min * 2.2 : 0);
        ctx.font = '600 11px Inter, sans-serif';
        ctx.textBaseline = 'middle';
        airports.forEach((p) => {
            const [x, y] = this.project(p.pos);
            if (this.offscreen(x, y)) return;
            ctx.beginPath();
            ctx.arc(x, y, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#287bcc';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = '700 12px Inter, sans-serif';
            const text = p.name;
            const w = ctx.measureText(text).width;
            if (free(x + 10, y - 7, w, 14)) ctx.fillText(text, x + 10, y);
        });
        ctx.font = '500 10.5px Inter, sans-serif';
        fixes.forEach((p) => {
            const [x, y] = this.project(p.pos);
            if (this.offscreen(x, y)) return;
            const active = p === this.selected;
            ctx.beginPath();
            ctx.moveTo(x, y - 5);
            ctx.lineTo(x + 4.5, y + 3.5);
            ctx.lineTo(x - 4.5, y + 3.5);
            ctx.closePath();
            ctx.strokeStyle = active ? '#ffdf94' : '#8fb4e3';
            ctx.lineWidth = active ? 2 : 1.3;
            ctx.stroke();
            if (!labelFixes && !active) return;
            const w = ctx.measureText(p.name).width;
            if (active || free(x + 7, y - 6, w, 12)) {
                ctx.fillStyle = active ? '#ffdf94' : '#c7d6ea';
                ctx.fillText(p.name, x + 7, y);
            }
        });
        if (this.selected) this.callout(ctx);
        this.readout.textContent = `${Math.round(this.view.k / this.fitK * 100)}%`;
    }

    callout(ctx) {
        const [x, y] = this.project(this.selected.pos);
        const lines = [this.selected.name, NavMap.geo(this.selected.pos), `${Math.round(this.selected.pos[0])}, ${Math.round(this.selected.pos[1])}`];
        ctx.font = '600 12px Inter, sans-serif';
        const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
        const left = Math.min(Math.max(8, x - w / 2), this.width - w - 8);
        const top = y - 72 < 8 ? y + 14 : y - 72;
        ctx.fillStyle = 'rgba(21, 29, 41, 0.95)';
        ctx.strokeStyle = '#3d5476';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(left, top, w, 58, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(lines[0], left + 8, top + 14);
        ctx.fillStyle = '#a8adb3';
        ctx.font = '500 11px "Fira Code", monospace';
        ctx.fillText(lines[1], left + 8, top + 30);
        ctx.fillStyle = '#6f7b8c';
        ctx.fillText(lines[2], left + 8, top + 46);
    }

    grid(ctx) {
        const step = 10000;
        const k = this.view.k;
        if (step * k < 40) return;
        ctx.strokeStyle = 'rgba(61, 84, 118, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        const startX = Math.floor(-this.view.x / k / step) * step;
        for (let wx = startX; wx * k + this.view.x < this.width; wx += step) {
            const x = Math.round(wx * k + this.view.x) + 0.5;
            ctx.moveTo(x, 0);
            ctx.lineTo(x, this.height);
        }
        const startY = Math.floor(-this.view.y / k / step) * step;
        for (let wy = startY; wy * k + this.view.y < this.height; wy += step) {
            const y = Math.round(wy * k + this.view.y) + 0.5;
            ctx.moveTo(0, y);
            ctx.lineTo(this.width, y);
        }
        ctx.stroke();
    }

    offscreen(x, y) {
        return x < -40 || y < -40 || x > this.width + 40 || y > this.height + 40;
    }

    local(event) {
        const rect = this.canvas.getBoundingClientRect();
        return [event.clientX - rect.left, event.clientY - rect.top];
    }

    spread() {
        const pts = [...this.pointers.values()];
        return Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
    }

    bind() {
        this.toggle.addEventListener('click', () => this.show(!this.open));
        const canvas = this.canvas;
        canvas.addEventListener('pointerdown', (event) => {
            canvas.setPointerCapture(event.pointerId);
            this.pointers.set(event.pointerId, this.local(event));
            this.moved = 0;
            this.start = this.local(event);
            if (this.pointers.size === 2) this.pinch = this.spread();
        });
        canvas.addEventListener('pointermove', (event) => {
            if (!this.pointers.has(event.pointerId)) return;
            const prev = this.pointers.get(event.pointerId);
            const now = this.local(event);
            this.pointers.set(event.pointerId, now);
            if (this.pointers.size === 2) {
                const spread = this.spread();
                const pts = [...this.pointers.values()];
                this.zoom(spread / this.pinch, (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2);
                this.pinch = spread;
                return;
            }
            this.moved += Math.abs(now[0] - prev[0]) + Math.abs(now[1] - prev[1]);
            this.view.x += now[0] - prev[0];
            this.view.y += now[1] - prev[1];
            this.schedule();
        });
        const release = (event) => {
            const tapped = this.pointers.size === 1 && this.moved < 5;
            this.pointers.delete(event.pointerId);
            if (!tapped) return;
            const [x, y] = this.start;
            this.selected = this.pick(x, y);
            this.schedule();
        };
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', (event) => this.pointers.delete(event.pointerId));
        canvas.addEventListener('wheel', (event) => {
            event.preventDefault();
            const [x, y] = this.local(event);
            this.zoom(Math.exp(-event.deltaY * 0.0015), x, y);
        }, { passive: false });
        this.host.querySelector('.navmap-in').addEventListener('click', () => this.zoom(1.5, this.width / 2, this.height / 2));
        this.host.querySelector('.navmap-out').addEventListener('click', () => this.zoom(1 / 1.5, this.width / 2, this.height / 2));
        this.host.querySelector('.navmap-fit').addEventListener('click', () => this.fit());
        this.search.addEventListener('input', () => {
            const term = this.search.value.trim().toUpperCase();
            if (!term) return;
            const match = this.points.find((p) => p.name === term) || this.points.find((p) => p.name.startsWith(term));
            if (match) this.focus(match);
        });
        window.addEventListener('resize', () => {
            if (!this.open) return;
            this.resize();
            this.schedule();
        });
    }
}

window.addEventListener('DOMContentLoaded', () => {
    const host = document.getElementById('navMap');
    const toggle = document.getElementById('mapToggle');
    if (host && toggle && typeof NAV_FIXES !== 'undefined') window.navMap = new NavMap(host, toggle);
});
