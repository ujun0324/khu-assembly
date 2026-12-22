/* 국제캠퍼스 노천극장 도면. 아래쪽 무대에서 위로 펼쳐지는 좌우 대칭 부채꼴이고, 학생 화면과 관계자 화면이 함께 씁니다.
   구역은 실제 극장처럼 입구 쪽(왼쪽)부터 A~E입니다. */
const THEATRE = (() => {
  const box = { x: 0, y: 0, w: 1320, h: 950 }, cx = 660, cy = 685, inner = 276, outer = 665;
  const stage = { x: cx, y: cy, r: 260 }, gate = { x: 300, y: 820 };
  // 통로의 방향: 왼쪽이 0도, 위가 90도, 오른쪽이 180도. 다섯 구역의 크기가 같습니다.
  const aisles = [12, 43.2, 74.4, 105.6, 136.8, 168];
  const tiers = [[0, 0.2, 5], [0.26, 0.51, 6], [0.57, 1, 10]]; // 가로 통로로 나뉜 세 단과 줄 수
  const mix = (a, b, t) => a + (b - a) * t;
  // side: 구역 안에서 0(시작 통로)~1(다음 통로), t: 0(무대 쪽)~1(맨 뒤)
  const point = (zone, side, t, gap) => {
    const r = mix(inner, outer, t), m = (gap / r) * 57.3;
    const a = (mix(aisles[zone] + m, aisles[zone + 1] - m, side) * Math.PI) / 180;
    return [cx - Math.cos(a) * r, cy - Math.sin(a) * r];
  };
  const steps = Array.from({ length: 13 }, (_, i) => i / 12);
  const shape = (zone) => "M" + [...steps.map((s) => point(zone, s, -0.025, 10)), ...steps.map((s) => point(zone, 1 - s, 1.025, 10))]
    .map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L") + "Z";
  const label = (zone) => point(zone, 0.5, 0.66, 0);
  // 줄 길이에 비례해 좌석(불빛) n개를 놓습니다. dense: 불빛이 많을 때 줄을 늘리는 비율
  const seats = (zone, n, dense) => {
    const rows = tiers.flatMap(([a, b, k]) => {
      const lines = Math.max(1, Math.round(k * dense));
      return Array.from({ length: lines }, (_, i) => mix(a, b, lines === 1 ? 0.5 : i / (lines - 1)));
    }).map((t) => {
      const [x1, y1] = point(zone, 0, t, 20), [x2, y2] = point(zone, 1, t, 20);
      return { t, long: Math.hypot(x2 - x1, y2 - y1) };
    });
    const sum = rows.reduce((s, r) => s + r.long, 0);
    let used = 0, want = 0;
    return rows.flatMap(({ t, long }) => {
      want += (n * long) / sum;
      const k = Math.round(want) - used; used += k;
      return Array.from({ length: k }, (_, i) => { const [x, y] = point(zone, k === 1 ? 0.5 : i / (k - 1), t, 20); return { x, y, t }; });
    });
  };
  return { box, stage, gate, shape, label, seats };
})();
