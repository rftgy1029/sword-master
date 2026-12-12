// 카드별 연출 설계. 색·길이·타격 시점·타격 정지·단계 표시를 한곳에 둔다.
// 3D 장면(src/game/three), 간편 화면(src/game/combatScene.js), 효과음(src/game/audio)이 모두 이 표를 읽는다.
//
// 시간은 모두 ms이고 '연출 시간표' 기준이다. 타격 정지(hitStop)로 화면이 멈춘 시간은 포함하지 않으므로
// 실제 재생 시간은 duration + hitStop의 합이다(realDuration).
// 모든 카드는 준비(windup) → 발동 → 타격(hits) 또는 효과 완성(moment) → 잔향 → 복귀 순서로 흐른다.
//
// role: melee(달려가 벤다) · ranged(제자리에서 쏜다) · self(용사에게 거는 효과) · curse(적에게 거는 효과)
// power: 타격의 세기. 1이 기본 베기이며 카메라 반응·불꽃 수·적의 밀려남에 곱한다.
// swings: 검 잔상을 그리는 구간 [시작, 끝, 색 번호]. 구간이 바뀌면 잔상을 끊는다.
// camera: 카메라 키 [시점, 장면, 세기(0~1, 생략하면 1)]. 시점은 marks의 이름·'hit'·'hit2'·'moment' 또는 ms 숫자다.
//   장면 이름은 src/game/three/cameraDirector.js의 CARD_SHOTS에 있다. 0ms와 duration에는 기본 구도가 자동으로 들어가고,
//   이웃한 키 사이는 부드럽게 이어진다. 타격 정지 동안에는 시간표가 멈추므로 카메라도 그 구도에 머문다.
export const CARD_MOTIONS = Object.freeze({
  strike: { style: 'slash', role: 'melee', color: 0xffe5a5, accent: 0xffa63d, core: 0xfff7e0,
    duration: 840, hits: [400], hitStop: [50], power: [1],
    marks: { windup: 150, plant: 335, follow: 480, guard: 560, leap: 600, land: 780 }, swings: [[338, 490, 0]],
    camera: [['windup', 'lunge', .6], ['hit', 'contact'], ['guard', 'contact', .7]] },
  heavy: { style: 'fracture', role: 'melee', color: 0xffb45b, accent: 0xff6a1f, core: 0xfff0c8,
    duration: 1300, hits: [700], hitStop: [95], power: [1.9],
    marks: { raise: 140, windup: 400, apex: 560, plant: 700, follow: 900, guard: 1020, leap: 1050, land: 1240 }, swings: [[610, 712, 0]],
    camera: [['raise', 'gather', .5], ['windup', 'gather'], ['apex', 'leap'], ['hit', 'quake'], ['follow', 'quake', .8]] },
  twin: { style: 'moons', role: 'melee', color: 0x8fd0ff, accent: 0xc59bff, core: 0xf2f4ff,
    duration: 1260, hits: [420, 650], hitStop: [40, 60], power: [.85, 1.25],
    marks: { windup: 160, plant: 335, turn: 505, follow: 745, guard: 920, leap: 960, land: 1180 }, swings: [[338, 505, 0], [566, 748, 1]],
    camera: [['windup', 'lunge', .5], ['hit', 'rise'], ['hit2', 'fall'], ['follow', 'fall', .7]] },
  flare: { style: 'wave', role: 'ranged', color: 0xd6bcff, accent: 0x9a8cff, core: 0xfbf4ff,
    duration: 1150, hits: [640], hitStop: [45], power: [1.15],
    marks: { windup: 360, launch: 420, follow: 500, guard: 900 }, swings: [[366, 486, 0]],
    camera: [['windup', 'aim'], ['launch', 'aim'], ['hit', 'wave'], [860, 'wave', .6]] },
  nova: { style: 'dawn', role: 'ranged', color: 0xffdd86, accent: 0xff9d5c, core: 0xfffbe6,
    duration: 1700, hits: [800], hitStop: [90], power: [2.2],
    marks: { raise: 200, windup: 650, hush: 650, launch: 745, linger: 1250 }, swings: [[745, 812, 0]],
    camera: [['raise', 'call', .8], ['hush', 'hush'], ['hit', 'hush'], [1040, 'radiance'], ['linger', 'radiance', .7]] },
  guard: { style: 'stone', role: 'self', color: 0xb7d4a1, accent: 0x7fe3c4, core: 0xf2ffe6,
    duration: 950, moment: 700, marks: { brace: 200, rise: 200, join: 560 },
    camera: [['brace', 'bulwark', .7], ['moment', 'bulwark']] },
  heal: { style: 'dew', role: 'self', color: 0x8bffce, accent: 0xffd9ec, core: 0xfffbe2,
    duration: 1050, moment: 760, marks: { bloom: 250, gather: 620 },
    camera: [['bloom', 'bloom', .8], ['moment', 'uplift']] },
  empower: { style: 'embers', role: 'self', color: 0xff9155, accent: 0xffd27a, core: 0xfff1d6,
    duration: 1000, moment: 520, marks: { ignite: 120, land: 610 },
    camera: [['ignite', 'coil', .4], [410, 'coil'], ['moment', 'surge'], [640, 'surge', .8]] },
  weaken: { style: 'seal', role: 'curse', color: 0xc9a56b, accent: 0x7a55a8, core: 0xffe9c4,
    duration: 1000, moment: 620, marks: { cast: 250, bind: 250 },
    camera: [['cast', 'cast'], ['moment', 'bind'], [760, 'bind', .8]] },
  focus: { style: 'focus', role: 'self', color: 0xc8e5ff, accent: 0x6fb6ff, core: 0xffffff,
    duration: 900, moment: 560, marks: { still: 220 },
    camera: [['still', 'still', .7], ['moment', 'still'], [700, 'still']] },
  flow: { style: 'wind', role: 'self', color: 0x9ee8df, accent: 0x58d6c0, core: 0xf0fffb,
    duration: 850, moment: 420, marks: { spin: 80, land: 600 }, swings: [[90, 590, 0]],
    camera: [['spin', 'whirl', .3], ['land', 'whirl']] },
  oath: { style: 'oath', role: 'self', color: 0xffefbd, accent: 0xffc94d, core: 0xfffaf0,
    duration: 1350, moment: 900, marks: { crest: 400, descend: 780, hold: 1150 },
    camera: [['crest', 'kneel'], [640, 'kneel'], [960, 'crown'], ['hold', 'crown', .8]] },
  riposte: { style: 'feint', role: 'melee', color: 0xd4b9ff, accent: 0x9d78eb, core: 0xf5eaff,
    duration: 940, hits: [430], hitStop: [40], power: [.85],
    marks: { windup: 170, plant: 365, follow: 500, guard: 610, leap: 650, land: 865 }, swings: [[363, 505, 0]],
    camera: [['windup', 'lunge', .35], ['hit', 'contact', .75], ['guard', 'bind', .45]] },
  bulwark: { style: 'ward', role: 'self', color: 0xa9edff, accent: 0x6ed8c9, core: 0xecfbff,
    duration: 980, moment: 610, marks: { brace: 180, gather: 390 },
    camera: [['brace', 'bulwark', .7], ['moment', 'still', .65]] },
  parry: { style: 'parry-ready', role: 'self', color: 0xf8daa0, accent: 0xb7dfff, core: 0xfff6de,
    duration: 800, moment: 480, marks: { brace: 145, join: 300 },
    camera: [['brace', 'still', .45], ['moment', 'bulwark', .75]] },
  tactics: { style: 'tactics-ready', role: 'self', color: 0xffd79e, accent: 0x79e1cc, core: 0xfff5d7,
    duration: 860, moment: 535, marks: { still: 175 },
    camera: [['still', 'still', .45], ['moment', 'still', .8]] },
  pierce: { style: 'thrust', role: 'melee', color: 0xabdfff, accent: 0x5a97ea, core: 0xeefaff,
    duration: 910, hits: [440], hitStop: [36], power: [.95],
    marks: { windup: 150, plant: 365, follow: 515, guard: 650 }, swings: [[355, 475, 0]],
    camera: [['windup', 'aim', .45], ['hit', 'contact', .8], ['guard', 'lunge', .35]] },
  brace: { style: 'brace', role: 'self', color: 0xffcd8e, accent: 0xdeb054, core: 0xffedc5,
    duration: 980, moment: 565, marks: { brace: 160, join: 400 },
    camera: [['brace', 'kneel', .48], ['moment', 'bulwark', .8]] },
  reprieve: { style: 'reprieve', role: 'self', color: 0xcff49f, accent: 0xf3cc70, core: 0xfff5c5,
    duration: 1070, moment: 705, marks: { bloom: 230, gather: 470 },
    camera: [['bloom', 'bloom', .65], ['gather', 'still', .4], ['moment', 'uplift', .75]] },
  recall: { style: 'recall', role: 'self', color: 0xdab3ff, accent: 0xa880ea, core: 0xffedff,
    duration: 940, moment: 545, marks: { gather: 190 },
    camera: [['gather', 'whirl', .38], ['moment', 'still', .65]] },
  counterParry: { style: 'counter-ready', role: 'self', color: 0xffda96, accent: 0xf19346, core: 0xfff4d2,
    duration: 900, moment: 565, marks: { brace: 190, join: 380 },
    camera: [['brace', 'coil', .45], ['moment', 'bulwark', .8]] },
});

/** 오답: 준비하던 힘이 흩어지는 짧은 연출 */
export const MISS_DURATION = 520;
/** 강화 카드는 타격 정지가 조금 더 길다 */
export const UPGRADE_STOP = 10;

/** 타격 정지까지 더한 실제 재생 시간(ms) */
export function realDuration(type, upgraded = false) {
  const recipe = CARD_MOTIONS[type];
  if (!recipe) return 0;
  return recipe.duration + (recipe.hitStop ?? []).reduce((sum, stop) => sum + stop + (upgraded ? UPGRADE_STOP : 0), 0);
}
