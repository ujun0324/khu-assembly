/* 선승관 배치도. 학생회가 안내한 1층, 2층 도면을 보고 단순하게 그렸고, 학생 화면과 관계자 화면이 함께 씁니다.
   무대가 아래쪽입니다. 1층은 왼쪽부터 A(관람석), B, C, D(바닥 좌석), E(관람석), 2층은 F(왼쪽), G(오른쪽) 구역입니다. */
const HALL = (() => {
  const box = { x: 0, y: 0, w: 1000, h: 1170 };
  const stage = { x: 500, y: 1032, w: 560, h: 236 };
  const outline = "M60 1010V470A440 430 0 0 1 940 470V1010H800V1160H200V1010Z";
  const stagePath = `M${stage.x - stage.w / 2} ${stage.y - stage.h / 2}h${stage.w}v${stage.h}h${-stage.w}Z`;
  const names = ["A", "B", "C", "D", "E", "F", "G"];
  const floor = [[200, 440, 80, 380], [300, 375, 124, 500], [438, 375, 124, 500], [576, 375, 124, 500], [720, 440, 80, 380]];
  // 2층은 1층을 둘러싼 띠입니다. 무대 쪽에서 시작해 위쪽 가운데까지 이어지는 바깥선과 안쪽선(왼쪽 기준)
  const outer = [[92, 890], [92, 385], [230, 232], [478, 232]], inner = [[176, 890], [176, 420], [268, 318], [478, 318]];
  const mirror = (list) => list.map(([x, y]) => [1000 - x, y]);
  const mix = (a, b, t) => a + (b - a) * t;
  const long = (list) => list.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - list[i][0], y - list[i][1]), 0);
  const walk = (list, far) => {
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1], list[i]], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (far <= d || i === list.length - 1) return [mix(a[0], b[0], far / d), mix(a[1], b[1], far / d)];
      far -= d;
    }
  };
  const lane = (t) => inner.map(([x, y], i) => [mix(x, outer[i][0], t), mix(y, outer[i][1], t)]);
  const path = (list) => "M" + list.map((p) => p.join(" ")).join("L") + "Z";
  const band = [...outer, ...[...inner].reverse()];
  const shape = (i) => {
    if (i > 4) return path(i === 5 ? band : mirror(band));
    const [x, y, w, h] = floor[i]; return `M${x} ${y}h${w}v${h}h${-w}Z`;
  };
  const label = (i) => { if (i > 4) return [i === 5 ? 134 : 866, 630]; const [x, y, w, h] = floor[i]; return [x + w / 2, y + h / 2]; };
  const wide = 84 * long(lane(0.5)), area = [...floor.map(([, , w, h]) => w * h), wide, wide], whole = area.reduce((a, b) => a + b);
  const gap = (total) => Math.sqrt(whole / total); // 불빛 사이의 간격
  // 2층 한쪽에 불빛 n개를 줄 길이에 비례해 놓습니다. 양 끝은 테두리에서 조금 띄웁니다.
  const upper = (n, total) => {
    const count = Math.max(1, Math.round(70 / gap(total)));
    const rows = Array.from({ length: count }, (_, i) => lane((7 + (70 * (i + 0.5)) / count) / 84)), sum = rows.reduce((s, r) => s + long(r) - 14, 0);
    let used = 0, want = 0;
    return rows.flatMap((r, row) => {
      const size = long(r) - 14; want += (n * size) / sum;
      const k = Math.round(want) - used; used += k;
      return Array.from({ length: k }, (_, i) => { const part = (i + 0.5) / k, [x, y] = walk(r, 7 + size * part); return { x, y, part, row }; });
    }).sort((a, b) => a.part - b.part || a.row - b.row);
  };
  // 불빛 total개를 구역 넓이에 비례해 나눕니다. 1층을 무대와 가까운 줄부터 켜고, 다음에 2층을 무대 쪽부터 양쪽 함께 켭니다.
  const seats = (total) => {
    const share = area.map((a) => (a / whole) * total), n = share.map(Math.floor);
    const rest = total - n.reduce((a, b) => a + b);
    share.map((v, i) => [v - n[i], i]).sort((a, b) => b[0] - a[0] || Math.abs(a[1] - 2) - Math.abs(b[1] - 2)).slice(0, rest).forEach(([, i]) => n[i]++);
    const down = floor.flatMap(([x, y, w, h], i) => {
      if (!n[i]) return [];
      const iw = w - 14, ih = h - 14, cols = Math.max(1, Math.round(iw / Math.sqrt((iw * ih) / n[i]))), rows = Math.ceil(n[i] / cols);
      return Array.from({ length: n[i] }, (_, k) => {
        const row = Math.floor(k / cols), here = Math.min(cols, n[i] - row * cols);
        return { x: x + w / 2 + ((k % cols) - (here - 1) / 2) * (iw / cols), y: y + h - 7 - (row + 0.5) * (ih / rows) };
      });
    }).sort((a, b) => Math.round(b.y - a.y) || Math.abs(a.x - stage.x) - Math.abs(b.x - stage.x));
    const left = upper(n[5], total), right = upper(n[6], total).map((d) => ({ ...d, x: 1000 - d.x }));
    return [...down, ...[...left, ...right].sort((a, b) => a.part - b.part)];
  };
  return { box, stage, outline, stagePath, names, shape, label, seats, gap };
})();

/* 개회 조건: 전체 정족수를 채우고, 정해진 수 이상의 단과대학이 각각 기준 인원을 채워야 합니다. */
function opening(s, counts = s.counts) {
  const count = Math.max(0, counts.reduce((a, b) => a + b, 0) + s.adjust), met = s.colleges.map((c, i) => counts[i] >= c.need);
  const reached = met.filter(Boolean).length;
  const people = Math.max(0, s.quorum - count), colleges = Math.max(0, s.minColleges - reached);
  return { count, met, reached, people, colleges, open: !people && !colleges };
}
