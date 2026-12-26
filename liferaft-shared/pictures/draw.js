/* Life Raft step drawings, made for this project. No words in them, so they work in every language.
   Classes, not colors, so the page can restyle them: p = the person who needs help, h = the helper,
   a = where to act, d = arrows and outlines, w = water, c = cloth, g = the ground and other things, k = dark in every color scheme. "l" classes are lines, "f" classes fills. */
'use strict';

const n = (v) => Math.round(v * 10) / 10;
const pts = (list) => 'M' + list.map(([x, y]) => `${n(x)} ${n(y)}`).join('L');
const line = (cls, width, ...points) => `<path class="${cls}" stroke-width="${width}" d="${pts(points)}"/>`;
const path = (cls, d, width) => `<path class="${cls}"${width ? ` stroke-width="${width}"` : ''} d="${d}"/>`;
const dot = (cls, x, y, r) => `<circle class="${cls}" cx="${x}" cy="${y}" r="${r}"/>`;
const box = (cls, x, y, w, h, r = 0) => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}"${r ? ` rx="${r}"` : ''}/>`;
const ground = (y = 176) => line('g', 3, [20, y], [300, y]);
/* A straight arrow with a head, from one point to another. */
function arrow(x1, y1, x2, y2, cls = 'dl', width = 4) {
  const a = Math.atan2(y2 - y1, x2 - x1), s = 10;
  const head = [[x2 - s * Math.cos(a - 0.6), y2 - s * Math.sin(a - 0.6)], [x2, y2], [x2 - s * Math.cos(a + 0.6), y2 - s * Math.sin(a + 0.6)]];
  return line(cls, width, [x1, y1], [x2, y2]) + line(cls, width, ...head);
}
/* Moving parts. The first frame of each one is the drawing at rest and shows the action, because that is
   what a phone that asks for less movement sees, and a page without a script. */
const move = (inner, values, dur, type = 'translate') => `<g><animateTransform attributeName="transform" type="${type}" values="${values}" dur="${dur}" repeatCount="indefinite"/>${inner}</g>`;
const change = (attribute, values, dur) => `<animate attributeName="${attribute}" values="${values}" dur="${dur}" repeatCount="indefinite"/>`;
const BEAT = '0.545s'; /* 110 a minute */
const beatDot = (x, y) => `<circle class="af" cx="${x}" cy="${y}" r="9">${change('r', '9;15;9', BEAT)}</circle>`;
const burst = (x, y, dur) => `<g class="al" stroke-width="3">${change('opacity', '1;0;0;1', dur)}<path d="M${x} ${y - 12}v-7M${x - 10} ${y - 8}l-6 -5M${x + 10} ${y - 8}l6 -5"/></g>`;

const PICTURES = {};
const add = (id, en, es, body) => { PICTURES[id] = { alt: [en, es], body }; };

/* Where the hands go: the middle of the chest, between the nipples. Seen from above. */
add('cpr-hands', 'Heel of one hand in the middle of the chest, between the nipples, with the other hand on top.', 'La base de una mano en medio del pecho, entre los pezones, con la otra mano encima.',
  line('pl', 16, [118, 88], [88, 150], [84, 186]) + line('pl', 16, [202, 88], [232, 150], [236, 186]) +
  dot('pf', 160, 38, 24) + box('pf', 148, 56, 24, 16) + path('pf', 'M112 78Q160 66 208 78L196 190H124Z') +
  dot('df', 126, 112, 3.5) + dot('df', 194, 112, 3.5) + `<path class="dl" stroke-width="2" stroke-dasharray="4 5" d="M132 112H188"/>` +
  line('hl', 17, [318, 70], [236, 96], [172, 108]) + line('hl', 17, [318, 140], [234, 134], [166, 120]) +
  box('hd', 141, 101, 38, 24, 11) + box('hf', 146, 97, 32, 18, 9) + `<circle class="al" cx="160" cy="112" r="27" stroke-width="3"/>`);

/* Pushes, at 110 a minute. */
(() => {
  const up = 'M70 134Q78 126 92 126H118Q140 126 160 126L190 128Q206 132 206 146V160H70Z';
  const down = 'M70 134Q78 126 92 126H118Q140 143 160 127L190 128Q206 132 206 146V160H70Z';
  add('cpr-push', 'Arms straight, push down on the middle of the chest, fast, and let it come all the way up.', 'Brazos rectos, presione en medio del pecho, rápido, y deje que suba por completo.',
    move(dot('hf', 140, 36, 18) + path('hs', 'M108 62Q140 50 172 62L165 132H115Z'), '0 0;0 14;0 0', BEAT) +
    ground(162) + dot('pf', 48, 143, 17) + box('pf', 60, 138, 14, 14) + line('pl', 17, [204, 151], [298, 151]) + line('pl', 10, [300, 152], [304, 137]) +
    `<path class="pf" d="${up}">${change('d', `${up};${down};${up}`, BEAT)}</path>` +
    move(line('hl', 13, [116, 64], [137, 112]) + line('hl', 13, [164, 64], [143, 112]) + box('hd', 125, 115, 30, 11, 5.5) + box('hf', 129, 108, 24, 10, 5), '0 0;0 14;0 0', BEAT) +
    arrow(196, 96, 196, 120) + beatDot(284, 40));
})();

/* A breath: head tilted back, chin lifted, nose pinched, mouth covered. */
(() => {
  const flat = 'M122 150H288V172H122Z', risen = 'M122 150Q180 128 250 150H288V172H122Z';
  add('breath', 'Tilt the head back and lift the chin. Pinch the nose, cover the mouth with yours and blow until the chest rises.', 'Incline la cabeza hacia atrás y levante el mentón. Apriete la nariz, cubra la boca con la suya y sople hasta que el pecho suba.',
    ground(174) + line('hl', 18, [262, 168], [214, 168], [228, 128]) + line('hl', 30, [226, 124], [182, 84]) +
    `<path class="pf" d="${risen}">${change('d', `${risen};${flat};${flat};${risen}`, '4s')}</path>` +
    dot('pf', 90, 150, 22) + path('pf', 'M80 132L84 114L96 130Z') + dot('pf', 116, 138, 9) + line('pl', 16, [108, 160], [124, 160]) +
    line('hl', 12, [176, 78], [122, 62], [86, 112]) + line('hl', 12, [192, 98], [178, 140], [130, 143]) +
    dot('hf', 115, 111, 21) + box('hd', 70, 122, 30, 12, 6) + box('hd', 108, 138, 26, 11, 5.5) +
    `<g>${change('opacity', '1;0;0;1', '4s')}${arrow(214, 140, 214, 112, 'al', 4)}</g>`);
})();

/* A baby: both thumbs side by side, just below the nipples. Seen from above. */
add('baby-push', 'Hold the chest with both hands and push with your two thumbs, side by side, just below the nipples.', 'Sujete el pecho con las dos manos y presione con los dos pulgares, uno al lado del otro, justo debajo de los pezones.',
  line('hl', 26, [40, 190], [96, 150], [112, 116]) + line('hl', 26, [280, 190], [224, 150], [208, 116]) +
  line('pl', 14, [132, 92], [108, 128], [104, 150]) + line('pl', 14, [188, 92], [212, 128], [216, 150]) +
  line('pl', 18, [146, 160], [132, 190]) + line('pl', 18, [174, 160], [188, 190]) +
  dot('pf', 160, 44, 30) + path('pf', 'M128 80Q160 66 192 80Q202 120 186 168H134Q118 120 128 80Z') +
  dot('df', 144, 100, 3) + dot('df', 176, 100, 3) +
  line('hl', 14, [104, 140], [152, 122]) + line('hl', 14, [216, 140], [168, 122]) +
  `<circle class="al" cx="160" cy="120" r="14" stroke-width="3">${change('r', '14;21;14', BEAT)}</circle>` + beatDot(284, 40));

/* A baby's breath: head level, mouth over mouth and nose. */
(() => {
  const flat = 'M112 150H230V172H112Z', risen = 'M112 150Q160 134 206 150H230V172H112Z';
  add('baby-breath', 'Keep the head level, face up. Cover the baby’s mouth and nose with your mouth and blow gently until the chest rises.', 'Mantenga la cabeza nivelada, mirando hacia arriba. Cubra la boca y la nariz del bebé con su boca y sople suavemente hasta que el pecho suba.',
    ground(174) + line('hl', 18, [268, 168], [222, 168], [236, 128]) + line('hl', 30, [234, 124], [176, 92]) +
    `<path class="pf" d="${risen}">${change('d', `${risen};${flat};${flat};${risen}`, '3s')}</path>` +
    line('pl', 13, [230, 162], [262, 164]) + dot('pf', 94, 154, 20) +
    line('hl', 11, [170, 84], [96, 70], [70, 140]) + dot('hf', 108, 116, 28) + box('hd', 56, 134, 24, 11, 5.5) +
    `<g>${change('opacity', '1;0;0;1', '3s')}${arrow(178, 140, 178, 118, 'al', 4)}</g>`);
})();

/* On their side, seen from above: top knee forward, head resting on a hand. */
add('recovery', 'Lying on their side, top knee bent forward, head resting on the hand.', 'Acostado de lado, la rodilla de arriba doblada hacia adelante y la cabeza apoyada en la mano.',
  ground(180) + line('pl', 15, [188, 170], [298, 170]) + line('pl', 34, [112, 156], [184, 162]) +
  line('pl', 13, [106, 164], [88, 176], [52, 176]) + dot('pf', 78, 148, 22) + dot('df', 70, 141, 2.6) + dot('df', 70, 157, 2.6) + path('dl', 'M84 144v10', 3) +
  line('pl', 19, [188, 154], [224, 172], [268, 160]) + line('pl', 12, [118, 146], [136, 176], [100, 172]) + box('pf', 66, 168, 34, 10, 5) +
  arrow(246, 124, 232, 152, 'al', 4) );

/* Five blows between the shoulder blades, the person leaning far forward. */
(() => {
  const raised = 'M214 74L248 72L240 38', hit = 'M214 70L204 96L160 96';
  add('back-blows', 'Lean them forward and hit firmly between the shoulder blades with the heel of your hand.', 'Inclínela hacia adelante y golpee con firmeza entre los omóplatos con la base de la mano.',
    ground(184) + line('pl', 17, [160, 182], [180, 130], [178, 116]) + line('pl', 34, [178, 114], [120, 108]) + dot('pf', 92, 112, 18) +
    line('pl', 12, [120, 114], [112, 164]) + line('hl', 18, [236, 182], [228, 128], [222, 118]) + line('hl', 32, [222, 116], [214, 72]) + dot('hf', 210, 44, 17) +
    line('hl', 12, [210, 82], [162, 140], [136, 128]) +
    `<path class="hl" stroke-width="13" d="${hit}">${change('d', `${hit};${raised};${raised};${hit}`, '1.2s')}</path>` +
    burst(150, 92, '1.2s'));
})();

/* Five pushes into the belly, from behind: just above the belly button, in and up. */
(() => {
  const arms = line('hl', 13, [186, 84], [178, 118], [140, 114]) + dot('hd', 136, 114, 11) + line('hl', 11, [188, 92], [170, 122], [148, 120]);
  add('belly-pushes', 'From behind, put your fist just above the belly button, hold it with the other hand and pull fast, in and up.', 'Desde atrás, ponga el puño justo encima del ombligo, sujételo con la otra mano y jale rápido, hacia adentro y arriba.',
    ground(186) + line('hl', 18, [196, 184], [192, 136], [190, 128]) + line('hl', 32, [190, 126], [188, 78]) + dot('hf', 188, 48, 17) +
    line('pl', 18, [140, 184], [150, 136], [152, 128]) + line('pl', 34, [152, 126], [152, 80]) + dot('pf', 150, 50, 18) +
    move(arms, '0 0;8 -8;0 0', '1.1s') + path('al', 'M104 132Q116 130 124 112', 5) + line('al', 5, [112, 114], [125, 110], [128, 124]));
})();

/* Press straight on the wound and don't let go. */
add('press', 'Press hard on the wound with a clean cloth or your hand, and don’t let go.', 'Presione con fuerza sobre la herida con un paño limpio o con la mano, y no suelte.',
  line('pl', 44, [30, 146], [290, 146]) + move(
    box('c', 128, 108, 66, 20, 6) +
    line('hl', 18, [122, 20], [146, 90]) + line('hl', 18, [200, 20], [176, 90]) +
    box('hd', 132, 96, 58, 16, 8) + box('hf', 138, 84, 46, 16, 8), '0 0;0 5;0 0', '1.5s') +
  line('al', 3, [112, 112], [98, 104]) + line('al', 3, [210, 112], [224, 104]) + arrow(252, 60, 252, 110));

/* A tourniquet above the wound, on the body's side, not on a joint. */
add('tourniquet', 'A tourniquet 2 to 3 inches (5 to 7.5 cm) above the wound, between the wound and the body, not on a joint.', 'Un torniquete de 2 a 3 pulgadas (5 a 7.5 cm) por encima de la herida, entre la herida y el cuerpo, no sobre una articulación.',
  line('pl', 56, [28, 96], [70, 104]) + line('pl', 38, [74, 108], [196, 126]) + line('pl', 28, [200, 128], [292, 134]) + dot('wj', 198, 127, 13) +
  path('al', 'M166 108l8 36M178 112l6 30', 5) + line('dl', 14, [116, 96], [108, 138]) + line('dl', 6, [96, 100], [130, 94]) +
  `<path class="dl" stroke-width="2" stroke-dasharray="3 4" d="M112 70V88M172 76V100"/>` + arrow(142, 74, 114, 72, 'dl', 3) + arrow(142, 74, 170, 76, 'dl', 3));

/* Lying flat with the feet raised about 12 inches. */
add('legs-up', 'Lying flat with the feet raised about 12 inches (30 cm) on something steady.', 'Acostado boca arriba con los pies levantados unas 12 pulgadas (30 cm) sobre algo firme.',
  ground() + dot('pf', 50, 156, 18) + line('pl', 30, [80, 162], [164, 162]) + line('pl', 11, [96, 168], [150, 172]) +
  box('g2', 236, 132, 58, 44, 6) + line('pl', 20, [170, 162], [214, 146], [268, 124]) + line('pl', 11, [270, 122], [276, 104]) +
  path('dl', 'M218 176V150', 2) + arrow(206, 170, 206, 146, 'al', 4));

/* A baby face down along a forearm, head lower than the body: blows between the shoulder blades. */
(() => {
  const raised = 'M262 46L222 18L188 34', hit = 'M262 46L214 56L172 82';
  add('baby-back', 'Lay the baby face down along your forearm, head lower than the body, and strike between the shoulder blades.', 'Acueste al bebé boca abajo sobre su antebrazo, con la cabeza más baja que el cuerpo, y golpee entre los omóplatos.',
    line('hl', 44, [292, 40], [296, 186]) + line('hl', 22, [276, 44], [258, 100]) + line('hl', 20, [258, 100], [120, 146]) + dot('hd', 112, 148, 11) +
    line('pl', 14, [214, 102], [240, 118], [238, 146]) + line('pl', 30, [210, 92], [142, 116]) + dot('pf', 118, 122, 20) + line('pl', 10, [150, 122], [140, 160]) +
    `<path class="hl" stroke-width="13" d="${hit}">${change('d', `${hit};${raised};${raised};${hit}`, '1.2s')}</path>` + burst(166, 82, '1.2s'));
})();

/* Then face up, head still lower: the heel of one hand on the middle of the breastbone. */
add('baby-chest', 'Turn the baby face up, head low, and push on the middle of the breastbone with the heel of one hand.', 'Ponga al bebé boca arriba, con la cabeza baja, y presione en medio del esternón con la base de una mano.',
  line('hl', 44, [292, 60], [296, 186]) + line('hl', 22, [278, 76], [252, 128]) + line('hl', 20, [252, 128], [122, 162]) +
  line('pl', 14, [214, 118], [244, 116], [262, 136]) + line('pl', 30, [210, 122], [140, 138]) + dot('pf', 112, 138, 20) + path('pf', 'M104 120L110 108L117 120Z') +
  move(line('hl', 14, [232, 24], [190, 56], [174, 104]) + box('hd', 158, 104, 30, 14, 7), '0 0;0 9;0 0', '0.8s') + arrow(130, 58, 130, 94, 'al', 4));

/* Chest pushes, for somebody pregnant or very large: the fist higher than for belly pushes, pulling straight back. */
(() => {
  const arms = line('hl', 13, [186, 80], [178, 104], [142, 94]) + dot('hd', 138, 94, 11) + line('hl', 11, [188, 88], [170, 102], [150, 98]);
  add('chest-pushes', 'Pregnant or very large: arms around the chest, fist on the middle of the breastbone, and pull firmly back.', 'Embarazada o muy corpulenta: rodee el pecho con los brazos, ponga el puño en medio del esternón y jale con firmeza hacia atrás.',
    ground(186) + line('hl', 18, [196, 184], [192, 136], [190, 128]) + line('hl', 32, [190, 126], [188, 78]) + dot('hf', 188, 48, 17) +
    line('pl', 18, [140, 184], [150, 136], [152, 128]) + line('pl', 34, [152, 126], [152, 80]) + path('pf', 'M144 100Q112 120 144 142Z') + dot('pf', 150, 50, 18) +
    move(arms, '0 0;8 0;0 0', '1.1s') + arrow(96, 92, 122, 92, 'al', 4));
})();

/* A small clock: this takes a while. */
const clock = (x, y) => `<circle class="dl" cx="${x}" cy="${y}" r="22" stroke-width="4"/>` + line('dl', 4, [x, y], [x, y - 14]) + line('dl', 4, [x, y], [x + 12, y + 6]);
const flowing = (d, width) => `<path class="wl" stroke-width="${width}" stroke-dasharray="14 7" stroke-dashoffset="0" d="${d}">${change('stroke-dashoffset', '0;-21', '0.6s')}</path>`;

add('cool-water', 'Hold the burn under cool running water, without ice.', 'Mantenga la quemadura bajo agua fresca corriente, sin hielo.',
  line('dl', 12, [300, 36], [176, 36], [176, 54]) + line('dl', 7, [240, 36], [240, 20]) + line('dl', 7, [228, 20], [252, 20]) +
  line('pl', 40, [34, 148], [196, 146]) + line('pl', 28, [200, 146], [250, 142]) + line('pl', 9, [254, 134], [288, 126]) + line('pl', 9, [258, 144], [294, 142]) + line('pl', 9, [252, 154], [284, 158]) +
  path('af', 'M150 134a26 9 0 1 0 52 0a26 9 0 1 0 -52 0') + flowing('M176 60V126', 11) + line('wl', 4, [158, 124], [142, 112]) + line('wl', 4, [194, 124], [210, 112]) + line('wl', 4, [156, 136], [136, 136]) + clock(56, 64));

add('drop-roll', 'Clothes on fire: stop, drop to the ground and roll.', 'Ropa en llamas: deténgase, tírese al suelo y ruede.',
  ground(172) + line('pl', 34, [112, 152], [196, 152]) + dot('pf', 80, 150, 20) + line('pl', 12, [124, 146], [98, 134], [76, 142]) + line('pl', 19, [204, 154], [248, 160], [292, 158]) +
  path('af', 'M134 132q-10 -14 2 -28q0 12 10 14q-2 -16 10 -24q0 16 8 20q6 10 -4 18z') + path('af', 'M184 134q-8 -12 2 -22q0 10 8 12q0 -12 8 -18q0 12 6 16q4 8 -4 12z') +
  path('dl', 'M106 92Q160 36 222 92', 5) + line('dl', 5, [204, 90], [222, 92], [224, 74]));

add('stroke-face', 'Ask for a smile. One side of the face may hang down.', 'Pídale que sonría. Un lado de la cara puede estar caído.',
  dot('pf', 160, 100, 76) + dot('df', 134, 78, 7) + dot('df', 188, 86, 7) + path('dl', 'M122 62Q134 56 148 62', 5) + path('dl', 'M176 72Q190 72 202 80', 5) +
  path('dl', 'M126 126Q142 144 164 136Q182 132 194 154', 6) + arrow(262, 84, 262, 136, 'al', 6));

(() => {
  const up = 'M180 90L212 84L256 66', down = 'M180 90L208 114L244 146';
  add('stroke-arms', 'Ask them to raise both arms. One may drift down.', 'Pídale que levante los dos brazos. Uno puede bajar solo.',
    dot('pf', 160, 46, 24) + line('pl', 42, [160, 98], [160, 180]) + line('pl', 16, [140, 90], [108, 84], [64, 66]) +
    `<path class="pl" stroke-width="16" d="${down}">${change('d', `${down};${up};${up};${down}`, '3.2s')}</path>` + arrow(278, 84, 278, 138, 'al', 5));
})();

add('stroke-speech', 'Ask them to say something. It may sound slurred or strange.', 'Pídale que diga algo. Puede sonar raro o arrastrar las palabras.',
  dot('pf', 62, 128, 40) + dot('df', 78, 116, 4.5) + path('dl', 'M70 146q10 6 22 -4', 4) +
  path('c', 'M128 36H292Q304 36 304 48V108Q304 120 292 120H174L128 146L144 120H128Q116 120 116 108V48Q116 36 128 36Z') +
  path('al', 'M134 80q9 -20 18 0t18 0q7 -26 16 -4t22 8q7 10 15 -10q9 -18 17 6t18 2', 5));

add('call', 'Call the emergency number right away. Every minute counts.', 'Llame al número de emergencia de inmediato. Cada minuto cuenta.',
  box('df', 52, 22, 92, 160, 16) + box('c', 62, 38, 72, 122, 6) + path('af', 'M82 72c-6 4 -6 12 -4 20c6 22 20 38 40 46c8 2 16 -2 18 -10l-18 -10l-8 8c-10 -6 -18 -16 -22 -26l8 -6l-4 -20z') +
  path('al', 'M154 62q14 16 0 32', 5) + path('al', 'M168 48q28 30 0 60', 5) + `<circle class="dl" cx="248" cy="112" r="44" stroke-width="6"/>` + line('dl', 6, [248, 112], [248, 80]) + line('al', 6, [248, 112], [270, 126]));

add('epinephrine', 'Help them use the epinephrine injector on the thigh, as its instructions show.', 'Ayúdele a usar el inyector de epinefrina en el muslo, como indican sus instrucciones.',
  line('pl', 52, [42, 132], [188, 142]) + line('pl', 34, [194, 142], [290, 170]) + dot('wj', 192, 142, 12) +
  box('c', 108, 40, 26, 72, 8) + box('af', 108, 40, 26, 16, 6) + box('df', 114, 110, 14, 10, 2) + box('hd', 98, 62, 46, 30, 13) + line('hl', 18, [142, 74], [176, 40], [222, 24]) +
  move(arrow(82, 56, 82, 104, 'al', 5), '0 0;0 7;0 0', '1.4s') + `<circle class="al" cx="121" cy="126" r="19" stroke-width="3"/>`);

add('scrape', 'Scrape the stinger off sideways with a card or a fingernail. Don’t squeeze it.', 'Raspe el aguijón de lado con una tarjeta o una uña. No lo apriete.',
  line('pl', 62, [34, 156], [286, 156]) + line('dl', 4, [168, 126], [176, 104]) + dot('af', 167, 127, 6) +
  move(path('c', 'M86 62L152 94L138 126L72 94Z') + line('hl', 17, [30, 34], [88, 82]) + dot('hd', 90, 84, 11), '0 0;20 0;0 0', '1.6s') + arrow(190, 92, 244, 92, 'al', 5));

add('seizure-safe', 'On the ground, something soft under the head, with furniture and sharp things moved away.', 'En el suelo, con algo suave debajo de la cabeza, y con los muebles y objetos filosos apartados.',
  ground(178) + box('c', 28, 162, 50, 16, 8) + dot('pf', 54, 146, 18) + line('pl', 30, [86, 160], [160, 162]) + line('pl', 18, [166, 162], [218, 168]) + line('pl', 11, [100, 152], [122, 126], [146, 140]) +
  line('dl', 6, [262, 104], [262, 176]) + line('dl', 6, [262, 140], [298, 140], [298, 176]) + arrow(214, 112, 252, 104, 'al', 5) + line('al', 3, [84, 120], [76, 108]) + line('al', 3, [98, 112], [96, 98]));

add('nothing-in-mouth', 'Put nothing in their mouth, not even your fingers.', 'No le ponga nada en la boca, ni siquiera los dedos.',
  dot('pf', 106, 100, 66) + dot('df', 126, 82, 6) + path('dl', 'M122 126q16 8 34 -2', 5) + line('g', 11, [184, 134], [268, 110]) + path('g2', 'M160 140a18 12 -16 1 0 34 -10a18 12 -16 1 0 -34 10') +
  line('al', 13, [192, 88], [266, 164]) + line('al', 13, [266, 88], [192, 164]));

/* Lying on the back, seen from above, for where the packs go. */
const lyingUp = () => line('pl', 15, [100, 76], [138, 50], [184, 48]) + line('pl', 15, [100, 124], [138, 150], [184, 152]) + line('pl', 22, [190, 86], [296, 80]) + line('pl', 22, [190, 114], [296, 120]) +
  dot('pf', 54, 100, 22) + box('pf', 72, 92, 20, 16) + path('pf', 'M90 70Q96 66 108 66L196 76Q204 100 196 124L108 134Q96 134 90 130Z');

add('cold-packs', 'Cold packs on the neck, armpits and groin, and fan the skin.', 'Compresas frías en el cuello, las axilas y la ingle, y abanique la piel.',
  lyingUp() + box('wf', 74, 76, 15, 15, 4) + box('wf', 74, 109, 15, 15, 4) + box('wf', 98, 62, 20, 18, 5) + box('wf', 98, 120, 20, 18, 5) + box('wf', 176, 90, 20, 20, 5) +
  path('wl', 'M116 30q14 -12 28 0t28 0t28 0', 4) + path('wl', 'M116 176q14 -12 28 0t28 0t28 0', 4));

add('warm-packs', 'Warm cloths on the neck, chest and groin. No hot water or heating pad.', 'Telas tibias en el cuello, el pecho y la ingle. Sin agua caliente ni almohadilla térmica.',
  lyingUp() + box('af', 74, 76, 15, 15, 4) + box('af', 74, 109, 15, 15, 4) + box('af', 118, 86, 28, 28, 6) + box('af', 176, 90, 20, 20, 5) +
  path('al', 'M132 56q-8 -10 0 -20t0 -20', 4) + path('al', 'M188 66q-8 -10 0 -20t0 -20', 4));

add('reach', 'Stay out of the water: reach with a pole, or throw a rope tied to something that floats.', 'Quédese fuera del agua: alcance con un palo o lance una cuerda atada a algo que flote.',
  box('g2', 196, 132, 124, 68, 4) + path('wl', 'M0 142q12 -9 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0', 4) + path('wl', 'M10 172q12 -9 24 0t24 0t24 0t24 0t24 0t24 0t24 0', 4) +
  dot('pf', 58, 126, 17) + line('pl', 11, [72, 134], [88, 116], [104, 110]) + line('dl', 6, [96, 108], [236, 114]) +
  line('hl', 28, [228, 118], [298, 122]) + dot('hf', 214, 94, 15) + line('hl', 11, [228, 108], [206, 116]) + arrow(140, 86, 186, 88, 'al', 5));

add('power-line', 'A power line down outdoors: stay at least 20 feet (6 meters) away until the power is off.', 'Cable de alta tensión caído en la calle: quédese al menos a 20 pies (6 metros) hasta que corten la corriente.',
  ground(176) + line('dl', 9, [44, 24], [44, 176]) + line('dl', 5, [24, 38], [64, 38]) + path('dl', 'M44 40Q96 62 90 148q-2 24 34 26', 4) +
  `<g class="al" stroke-width="4">${change('opacity', '1;0.2;1', '0.5s')}<path d="M128 166l10 -18M136 174l22 -8M112 162l-4 -20"/></g>` +
  dot('hf', 270, 84, 15) + line('hl', 24, [270, 112], [270, 138]) + line('hl', 11, [268, 142], [258, 174]) + line('hl', 11, [272, 142], [284, 174]) + line('hl', 9, [262, 110], [240, 100]) +
  arrow(196, 190, 130, 190, 'al', 4) + arrow(196, 190, 262, 190, 'al', 4));

add('push-away', 'Stand on something dry and push the person away with something dry that isn’t metal, such as a broom.', 'Párese sobre algo seco y aparte a la persona con algo seco que no sea de metal, como una escoba.',
  ground(176) + box('g2', 204, 168, 86, 10, 3) + dot('hf', 250, 56, 17) + line('hl', 28, [250, 90], [250, 126]) + line('hl', 13, [246, 130], [236, 166]) + line('hl', 13, [254, 130], [266, 166]) +
  line('hl', 11, [244, 88], [214, 102], [196, 108]) + line('dl', 6, [214, 104], [118, 122]) + line('dl', 16, [112, 108], [122, 138]) +
  dot('pf', 76, 90, 17) + line('pl', 28, [80, 118], [76, 140]) + line('pl', 12, [74, 144], [66, 174]) + line('pl', 12, [82, 144], [96, 174]) + line('pl', 10, [82, 112], [104, 124]) +
  path('af', 'M20 104l18 8h-12l14 16l-26 -12h12z') + arrow(110, 70, 62, 62, 'al', 4));

add('splint', 'Splint it the way it lies: a board with soft padding, tied above and below the injury.', 'Ponga una férula sin cambiar la posición: una tabla con relleno suave, atada por encima y por debajo de la lesión.',
  box('g2', 34, 130, 248, 16, 6) + box('c', 58, 114, 200, 16, 8) + line('pl', 32, [46, 97], [236, 97]) + dot('pf', 262, 98, 17) + line('pl', 8, [268, 88], [292, 82]) +
  path('al', 'M152 82l8 30M166 82l4 28', 5) + line('hl', 11, [102, 76], [102, 150]) + line('hl', 11, [214, 76], [214, 150]) + dot('hd', 102, 74, 9) + dot('hd', 214, 74, 9));

add('nosebleed', 'Lean forward and squeeze the soft part of the nose shut for a full 10 minutes.', 'Inclínese hacia adelante y apriete la parte blanda de la nariz durante 10 minutos completos.',
  line('pl', 46, [110, 142], [96, 204]) + dot('pf', 138, 92, 48) + path('pf', 'M178 100L212 124L174 132Z') + dot('df', 162, 92, 5.5) +
  line('hl', 11, [256, 160], [222, 128], [200, 122]) + line('hl', 11, [246, 96], [208, 106], [196, 116]) + path('af', 'M214 140q-10 14 0 19q10 -5 0 -19z') + clock(272, 40));

add('tick', 'Grab the tick close to its head with tweezers and pull it straight out, slowly.', 'Agarre la garrapata cerca de la cabeza con pinzas y jálela recto hacia afuera, despacio.',
  box('pf', 20, 156, 280, 44, 12) + move(line('dl', 3, [150, 146], [132, 136]) + line('dl', 3, [150, 138], [130, 122]) + line('dl', 3, [170, 146], [188, 136]) + line('dl', 3, [170, 138], [190, 122]) +
    dot('df', 160, 130, 16) + line('dl', 7, [160, 144], [160, 158]) + line('g', 9, [118, 36], [153, 153]) + line('g', 9, [202, 36], [167, 153]), '0 0;0 -18;0 0', '2.2s') + arrow(240, 130, 240, 70, 'al', 6));

add('hold-head', 'Hold the head with both hands, in line with the back.', 'Sostenga la cabeza con las dos manos, alineada con la espalda.',
  dot('pf', 112, 100, 28) + line('pl', 52, [170, 100], [268, 100]) + line('pl', 15, [152, 80], [190, 62], [250, 58]) + line('pl', 15, [152, 120], [190, 138], [250, 142]) +
  `<path class="dl" stroke-width="3" stroke-dasharray="7 7" d="M36 100H308"/>` + line('hl', 17, [34, 26], [96, 62]) + line('hl', 17, [34, 174], [96, 138]) + box('hd', 90, 58, 46, 20, 10) + box('hd', 90, 122, 46, 20, 10));

add('warm-soak', 'Soak the part in warm water, never hot: 104 to 108 °F (40 to 42 °C).', 'Remoje la parte en agua tibia, nunca caliente: de 104 a 108 °F (40 a 42 °C).',
  path('g2', 'M52 118H262L242 184H72Z') + line('pl', 26, [256, 40], [190, 134]) + dot('pf', 178, 146, 19) + line('pl', 9, [166, 150], [132, 156]) + line('pl', 9, [172, 160], [144, 172]) + line('pl', 9, [172, 134], [140, 134]) +
  flowing('M64 130q12 -8 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0', 4) + path('al', 'M84 100q-8 -10 0 -20t0 -20', 4) + path('al', 'M112 100q-8 -10 0 -20t0 -20', 4) +
  box('c', 284, 38, 16, 96, 8) + dot('af', 292, 132, 13) + line('al', 7, [292, 132], [292, 78]));

add('eye-rinse', 'Rinse the open eye with a gentle stream of cool water, the hurt eye lower than the other.', 'Enjuague el ojo abierto con un chorro suave de agua fresca, con el ojo afectado más abajo que el otro.',
  `<g transform="rotate(-22 150 110)">` + dot('pf', 150, 112, 74) + dot('df', 122, 96, 7) + path('c', 'M160 108q18 -16 36 0q-18 16 -36 0z') + dot('k', 178, 108, 6) + path('dl', 'M112 150q30 12 56 0', 5) + `</g>` +
  flowing('M268 22Q232 40 190 84', 9) + line('wl', 4, [206, 110], [232, 126]) + line('wl', 4, [198, 120], [212, 146]) + line('dl', 16, [286, 10], [264, 26]) + line('hl', 13, [196, 58], [224, 74]) + clock(46, 40));

/* ---- Around the home ---- */
const bubble = (x, y, r, rise) => `<circle class="wl" cx="${x}" cy="${y}" r="${r}" stroke-width="3">${change('cy', `${y};${y - rise};${y}`, '0.9s')}</circle>`;

add('strain', 'Cloudy water? Let it settle, or pour it through a clean cloth or a coffee filter.', '¿Agua turbia? Déjela reposar o pásela por una tela limpia o un filtro de café.',
  path('g2', 'M104 120H220L208 186H116Z') + path('c', 'M92 116Q162 146 232 116L224 108Q162 132 100 108Z') + dot('k', 142, 122, 4) + dot('k', 184, 123, 3) + dot('k', 164, 129, 3.5) +
  path('c', 'M50 28L106 14L122 54L70 72Z') + path('wf', 'M58 44L112 30L122 54L70 72Z') + path('c', 'M106 14L134 36L122 54Z') + path('dl', 'M54 32Q34 38 62 64', 6) + flowing('M134 38Q160 58 160 108', 9) + path('wf', 'M120 160H204L200 186H124Z'));

add('boil', 'Bring the water to a rolling boil for 1 minute.', 'Hierva el agua a borbotones durante 1 minuto.',
  path('df', 'M92 82H228L216 146H104Z') + line('dl', 8, [76, 90], [92, 90]) + line('dl', 8, [228, 90], [244, 90]) + path('wf', 'M98 96H222L214 140H106Z') +
  bubble(130, 126, 7, 22) + bubble(162, 118, 9, 24) + bubble(194, 128, 6, 20) + line('g', 4, [130, 70], [124, 54], [132, 40]) + line('g', 4, [176, 70], [170, 52], [178, 36]) +
  path('af', 'M122 186q-12 -14 4 -30q0 12 10 16q-2 -16 12 -22q-2 18 10 22q8 8 -2 14z') + path('af', 'M178 186q-12 -14 4 -30q0 12 10 16q-2 -16 12 -22q-2 18 10 22q8 8 -2 14z') + clock(44, 46));

add('wait', 'Stir well and wait at least 30 minutes before you drink it.', 'Mezcle bien y espere al menos 30 minutos antes de beberla.',
  box('c', 120, 52, 96, 134, 16) + path('wf', 'M124 96H212V170Q212 182 200 182H136Q124 182 124 170Z') + box('g2', 142, 34, 52, 18, 5) +
  line('dl', 7, [192, 20], [168, 108]) + path('al', 'M142 118q24 -18 50 0', 5) + line('al', 5, [180, 114], [192, 118], [190, 105]) + clock(64, 100));

add('generator-out', 'Run a generator only outdoors, more than 20 feet (6 meters) from windows, doors and vents.', 'Use el generador solo afuera, a más de 20 pies (6 metros) de ventanas, puertas y ventilaciones.',
  ground(176) + path('g2', 'M18 176V88L70 50L122 88V176Z') + box('c', 36, 110, 28, 26) + box('c', 84, 128, 24, 48) + box('hf', 236, 134, 62, 36, 6) + dot('k', 248, 172, 7) + dot('k', 286, 172, 7) +
  line('dl', 5, [236, 138], [222, 126]) + move(`<circle class="g" cx="266" cy="112" r="9" stroke-width="4"/><circle class="g" cx="284" cy="92" r="12" stroke-width="4"/>`, '0 0;8 -10;0 0', '1.6s') +
  arrow(172, 190, 124, 190, 'al', 4) + arrow(172, 190, 232, 190, 'al', 4));

add('generator-no', 'Never run a generator in a home or a garage, not even with the doors and windows open.', 'Nunca use un generador dentro de la casa o el garaje, ni con las puertas y ventanas abiertas.',
  ground(178) + path('g2', 'M44 178V80L160 26L276 80V178Z') + box('c', 94, 92, 132, 86) + box('hf', 128, 136, 64, 36, 6) + dot('k', 140, 174, 6) + dot('k', 180, 174, 6) +
  `<circle class="g" cx="204" cy="126" r="9" stroke-width="4"/><circle class="g" cx="212" cy="104" r="11" stroke-width="4"/>` + line('al', 15, [104, 100], [216, 176]) + line('al', 15, [216, 100], [104, 176]));

add('crawl', 'Crawl low under the smoke.', 'Gatee por debajo del humo.',
  path('g2', 'M0 0H320V74Q292 90 262 74Q232 92 202 74Q172 90 142 74Q112 92 82 74Q52 90 22 74L0 82Z') + ground(176) +
  line('pl', 30, [122, 134], [196, 126]) + dot('pf', 228, 122, 18) + line('pl', 13, [192, 132], [210, 172], [226, 172]) + line('pl', 15, [126, 136], [110, 170], [68, 172]) + arrow(256, 154, 300, 154, 'al', 6));

add('feel-door', 'Feel a door before you open it. Hot, or smoke around it? Keep it closed.', 'Toque la puerta antes de abrirla. ¿Está caliente o sale humo? Déjela cerrada.',
  ground(186) + box('c', 164, 28, 96, 158) + dot('k', 180, 112, 7) + line('g', 6, [270, 40], [278, 30], [270, 20]) + line('g', 6, [286, 60], [294, 50], [286, 40]) +
  dot('pf', 74, 70, 20) + line('pl', 34, [74, 110], [74, 140]) + line('pl', 14, [70, 140], [62, 182]) + line('pl', 14, [80, 140], [92, 182]) + line('pl', 13, [82, 108], [120, 104], [150, 84]) +
  path('pf', 'M146 72q14 -8 16 6l-2 16q-8 8 -16 0z') + path('al', 'M224 60q-10 -12 0 -24', 5) + path('al', 'M242 64q-10 -12 0 -24', 5));

add('cover-head', 'Get low and cover your head and neck with your arms.', 'Agáchese y cúbrase la cabeza y el cuello con los brazos.',
  ground(178) + line('g', 4, [36, 24], [36, 178]) + box('g2', 236, 108, 56, 70, 8) + line('pl', 18, [118, 160], [152, 172], [104, 172]) + line('pl', 36, [120, 148], [166, 128]) +
  dot('pf', 192, 142, 18) + line('pl', 13, [164, 124], [196, 116], [214, 140]) + line('pl', 13, [160, 132], [184, 108], [206, 122]) + arrow(150, 66, 150, 102, 'al', 6));

add('under-table', 'Get under a sturdy table, cover your head and neck, and hold on.', 'Métase debajo de una mesa resistente, cúbrase la cabeza y el cuello y agárrese.',
  ground(180) + move(line('dl', 12, [66, 70], [258, 70]) + line('dl', 9, [80, 76], [80, 180]) + line('dl', 9, [244, 76], [244, 180]), '0 0;4 0;-4 0;0 0', '0.5s') +
  line('pl', 17, [118, 166], [140, 176], [96, 176]) + line('pl', 32, [120, 150], [164, 138]) + dot('pf', 190, 130, 17) + line('pl', 12, [156, 132], [184, 108], [206, 124]) +
  line('pl', 12, [166, 144], [206, 148], [240, 140]) + line('al', 4, [30, 104], [48, 96]) + line('al', 4, [30, 130], [50, 130]) + line('al', 4, [292, 104], [274, 96]) + line('al', 4, [292, 130], [272, 130]));

const water = (y) => path('wl', `M0 ${y}q12 -10 24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0t24 0`, 5);
const car = (x, y) => path('g2', `M${x} ${y}L${x + 22} ${y - 30}H${x + 100}L${x + 130} ${y}H${x + 160}V${y + 32}H${x - 20}V${y}Z`) + box('c', x + 30, y - 24, 30, 20) + box('c', x + 66, y - 24, 30, 20) + dot('k', x + 12, y + 32, 13) + dot('k', x + 128, y + 32, 13);

add('no-water-drive', 'Never walk, swim or drive through flood water.', 'Nunca camine, nade ni conduzca por el agua de una inundación.',
  car(90, 122) + water(148) + water(172) + line('al', 14, [108, 56], [212, 158]) + line('al', 14, [212, 56], [108, 158]));

add('car-roof', 'Car trapped in fast water? Stay inside. If the water rises inside, climb onto the roof.', '¿Auto atrapado en agua rápida? Quédese adentro. Si el agua sube adentro, suba al techo.',
  car(84, 134) + box('wf', 115, 120, 28, 9, 2) + box('wf', 151, 120, 28, 9, 2) + dot('pf', 150, 46, 15) + line('pl', 24, [150, 74], [150, 90]) + line('pl', 10, [142, 72], [120, 48]) + line('pl', 10, [158, 72], [182, 92]) + line('pl', 11, [146, 92], [134, 102]) + line('pl', 11, [154, 92], [170, 102]) +
  water(144) + water(166) + arrow(262, 112, 262, 66, 'al', 6));

add('go-inside', 'Go into a building, or into a car with a roof.', 'Entre en un edificio o en un auto con techo.',
  ground(178) + path('g2', 'M36 178V94L108 44L180 94V178Z') + box('c', 70, 110, 70, 56) + dot('pf', 105, 128, 13) + line('pl', 20, [105, 152], [105, 162]) +
  `<g>${change('opacity', '1;0.25;1;1', '1.4s')}${path('af', 'M266 10L228 88H250L230 156L292 66H266L292 10Z')}</g>` + arrow(232, 172, 190, 172, 'al', 6));

add('fridge-closed', 'Keep the refrigerator and freezer doors closed.', 'Mantenga cerradas las puertas del refrigerador y del congelador.',
  ground(182) + box('c', 116, 20, 90, 160, 10) + line('g', 4, [116, 76], [206, 76]) + line('dl', 8, [190, 40], [190, 60]) + line('dl', 8, [190, 92], [190, 128]) +
  path('wl', 'M140 36v28M128 42l24 16M152 42l-24 16', 4) + clock(260, 62) + arrow(66, 110, 108, 110, 'al', 6));

add('go-bag', 'Take your kit, medicines, documents, chargers and pets.', 'Lleve su kit, medicinas, documentos, cargadores y mascotas.',
  ground(182) + path('hl', 'M104 46Q104 24 124 24Q144 24 144 46', 8) + path('hf', 'M78 68Q78 46 102 46H146Q170 46 170 68V182H78Z') + box('hs', 92, 126, 64, 42, 10) +
  box('c', 107, 68, 34, 42, 6) + box('af', 118, 74, 12, 30, 2) + box('af', 109, 83, 30, 12, 2) +
  box('c', 20, 112, 46, 68, 4) + line('g', 4, [28, 128], [56, 128]) + line('g', 4, [28, 142], [56, 142]) + line('g', 4, [28, 156], [46, 156]) +
  box('df', 30, 48, 24, 30, 5) + line('dl', 4, [36, 48], [36, 36]) + line('dl', 4, [48, 48], [48, 36]) + path('dl', 'M42 78Q42 100 62 100Q76 100 78 112', 4) +
  box('hs', 186, 134, 30, 48, 7) + box('c', 190, 122, 22, 14, 3) + box('c', 186, 148, 30, 18, 0) + box('af', 197, 150, 8, 14, 1) + box('af', 194, 153, 14, 8, 1) +
  path('pf', 'M236 182Q230 140 262 130L288 140V182H274L270 164H262L258 182Z') + dot('pf', 280, 122, 18) + path('pf', 'M290 116L310 122Q312 134 298 134H288Z') +
  path('pf', 'M266 104L272 130L256 122Z') + dot('k', 284, 116, 3) + dot('k', 307, 124, 3) + line('pl', 9, [238, 170], [224, 148]));

add('seal-window', 'Told to seal the room? Tape plastic sheeting over the windows and vents.', '¿Le indican sellar el cuarto? Pegue plástico con cinta sobre ventanas y ventilaciones.',
  box('c', 100, 36, 140, 120, 6) + line('g', 5, [170, 36], [170, 156]) + line('g', 5, [100, 96], [240, 96]) + `<path class="dl" stroke-width="3" stroke-dasharray="8 6" d="M88 24H252V168H88Z"/>` +
  line('hl', 12, [90, 26], [250, 26]) + line('hl', 12, [250, 26], [250, 166]) + line('hl', 12, [250, 166], [90, 166]) + line('hl', 12, [90, 166], [90, 100]) + dot('hd', 90, 96, 12) + line('pl', 16, [30, 190], [56, 140], [86, 104]));

add('text', 'Send text messages instead of calling.', 'Envíe mensajes de texto en vez de llamar.',
  box('df', 92, 12, 112, 176, 18) + box('c', 102, 30, 92, 134, 6) + box('hs', 110, 44, 62, 24, 10) + box('wf', 124, 76, 62, 24, 10) + box('hs', 110, 108, 50, 24, 10) +
  dot('g2', 148, 177, 6) + path('al', 'M220 56q14 16 0 32', 5) + path('al', 'M236 42q28 30 0 60', 5));

/* The same drawing without its movement, for a page without a script. */
const still = (body) => body.replace(/<animate[^>]*\/>/g, '');

module.exports = { PICTURES, size: [320, 200], still };
