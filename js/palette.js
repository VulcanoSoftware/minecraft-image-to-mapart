/*
 * Minecraft map color palette, blocks and templates.
 *
 * Every map color has a base RGB value. On a map each base color appears in
 * up to four shades, depending on the height of the block relative to the
 * block directly north of it:
 *   shade 0  (x180/255) - block is LOWER than its northern neighbour
 *   shade 1  (x220/255) - same height (flat)
 *   shade 2  (x255/255) - block is HIGHER than its northern neighbour
 *   shade 3  (x135/255) - not obtainable in survival (map files only)
 */
(function (root) {
  'use strict';

  const SHADE_MULTIPLIERS = [180, 220, 255, 135];

  // Supported Minecraft versions. `minor` is used to filter blocks / colors.
  // DataVersion is the lowest of each range so newer game versions upgrade it.
  const VERSIONS = [
    { id: '1.21.4', label: 'Java 1.21.4+', minor: 21.4, dataVersion: 4189 },
    { id: '1.21', label: 'Java 1.21 – 1.21.3', minor: 21, dataVersion: 3953 },
    { id: '1.20.5', label: 'Java 1.20.5 – 1.20.6', minor: 20.5, dataVersion: 3837 },
    { id: '1.20', label: 'Java 1.20 – 1.20.4', minor: 20, dataVersion: 3463 },
    { id: '1.19', label: 'Java 1.19.x', minor: 19, dataVersion: 3105 },
    { id: '1.18', label: 'Java 1.18.x', minor: 18, dataVersion: 2860 },
    { id: '1.17', label: 'Java 1.17.x', minor: 17, dataVersion: 2724 },
    { id: '1.16', label: 'Java 1.16.x', minor: 16, dataVersion: 2566 },
    { id: '1.13', label: 'Java 1.13 – 1.15', minor: 13, dataVersion: 1519 },
  ];

  const DYES = [
    ['white', 'White', 8, 36],
    ['orange', 'Orange', 15, 37],
    ['magenta', 'Magenta', 16, 38],
    ['light_blue', 'Light Blue', 17, 39],
    ['yellow', 'Yellow', 18, 40],
    ['lime', 'Lime', 19, 41],
    ['pink', 'Pink', 20, 42],
    ['gray', 'Gray', 21, 43],
    ['light_gray', 'Light Gray', 22, 44],
    ['cyan', 'Cyan', 23, 45],
    ['purple', 'Purple', 24, 46],
    ['blue', 'Blue', 25, 47],
    ['brown', 'Brown', 26, 48],
    ['green', 'Green', 27, 49],
    ['red', 'Red', 28, 50],
    ['black', 'Black', 29, 51],
  ];

  // Base map colors (Java Edition 1.17+ ids).
  const COLORS = [
    { id: 1, key: 'grass', name: 'Grass', rgb: [127, 178, 56] },
    { id: 2, key: 'sand', name: 'Sand', rgb: [247, 233, 163] },
    { id: 3, key: 'wool', name: 'Cobweb / Mushroom Stem', rgb: [199, 199, 199] },
    { id: 4, key: 'fire', name: 'Fire (Redstone)', rgb: [255, 0, 0] },
    { id: 5, key: 'ice', name: 'Ice', rgb: [160, 160, 255] },
    { id: 6, key: 'metal', name: 'Metal (Iron)', rgb: [167, 167, 167] },
    { id: 7, key: 'plant', name: 'Plant (Leaves)', rgb: [0, 124, 0] },
    { id: 8, key: 'snow', name: 'White', rgb: [255, 255, 255] },
    { id: 9, key: 'clay', name: 'Clay', rgb: [164, 168, 184] },
    { id: 10, key: 'dirt', name: 'Dirt', rgb: [151, 109, 77] },
    { id: 11, key: 'stone', name: 'Stone', rgb: [112, 112, 112] },
    { id: 12, key: 'water', name: 'Water', rgb: [64, 64, 255], unsupported: true },
    { id: 13, key: 'wood', name: 'Oak Wood', rgb: [143, 119, 72] },
    { id: 14, key: 'quartz', name: 'Quartz', rgb: [255, 252, 245] },
    { id: 15, key: 'orange', name: 'Orange', rgb: [216, 127, 51] },
    { id: 16, key: 'magenta', name: 'Magenta', rgb: [178, 76, 216] },
    { id: 17, key: 'light_blue', name: 'Light Blue', rgb: [102, 153, 216] },
    { id: 18, key: 'yellow', name: 'Yellow', rgb: [229, 229, 51] },
    { id: 19, key: 'lime', name: 'Lime', rgb: [127, 204, 25] },
    { id: 20, key: 'pink', name: 'Pink', rgb: [242, 127, 165] },
    { id: 21, key: 'gray', name: 'Gray', rgb: [76, 76, 76] },
    { id: 22, key: 'light_gray', name: 'Light Gray', rgb: [153, 153, 153] },
    { id: 23, key: 'cyan', name: 'Cyan', rgb: [76, 127, 153] },
    { id: 24, key: 'purple', name: 'Purple', rgb: [127, 63, 178] },
    { id: 25, key: 'blue', name: 'Blue', rgb: [51, 76, 178] },
    { id: 26, key: 'brown', name: 'Brown', rgb: [102, 76, 51] },
    { id: 27, key: 'green', name: 'Green', rgb: [102, 127, 51] },
    { id: 28, key: 'red', name: 'Red', rgb: [153, 51, 51] },
    { id: 29, key: 'black', name: 'Black', rgb: [25, 25, 25] },
    { id: 30, key: 'gold', name: 'Gold', rgb: [250, 238, 77] },
    { id: 31, key: 'diamond', name: 'Diamond', rgb: [92, 219, 213] },
    { id: 32, key: 'lapis', name: 'Lapis', rgb: [74, 128, 255] },
    { id: 33, key: 'emerald', name: 'Emerald', rgb: [0, 217, 58] },
    { id: 34, key: 'podzol', name: 'Podzol / Spruce', rgb: [129, 86, 49] },
    { id: 35, key: 'nether', name: 'Netherrack', rgb: [112, 2, 0] },
    { id: 36, key: 't_white', name: 'White Terracotta', rgb: [209, 177, 161] },
    { id: 37, key: 't_orange', name: 'Orange Terracotta', rgb: [159, 82, 36] },
    { id: 38, key: 't_magenta', name: 'Magenta Terracotta', rgb: [149, 87, 108] },
    { id: 39, key: 't_light_blue', name: 'Light Blue Terracotta', rgb: [112, 108, 138] },
    { id: 40, key: 't_yellow', name: 'Yellow Terracotta', rgb: [186, 133, 36] },
    { id: 41, key: 't_lime', name: 'Lime Terracotta', rgb: [103, 117, 53] },
    { id: 42, key: 't_pink', name: 'Pink Terracotta', rgb: [160, 77, 78] },
    { id: 43, key: 't_gray', name: 'Gray Terracotta', rgb: [57, 41, 35] },
    { id: 44, key: 't_light_gray', name: 'Light Gray Terracotta', rgb: [135, 107, 98] },
    { id: 45, key: 't_cyan', name: 'Cyan Terracotta', rgb: [87, 92, 92] },
    { id: 46, key: 't_purple', name: 'Purple Terracotta', rgb: [122, 73, 88] },
    { id: 47, key: 't_blue', name: 'Blue Terracotta', rgb: [76, 62, 92] },
    { id: 48, key: 't_brown', name: 'Brown Terracotta', rgb: [76, 50, 35] },
    { id: 49, key: 't_green', name: 'Green Terracotta', rgb: [76, 82, 42] },
    { id: 50, key: 't_red', name: 'Red Terracotta', rgb: [142, 60, 46] },
    { id: 51, key: 't_black', name: 'Black Terracotta', rgb: [37, 22, 16] },
    { id: 52, key: 'crimson_nylium', name: 'Crimson Nylium', rgb: [189, 48, 49], v: 16 },
    { id: 53, key: 'crimson_stem', name: 'Crimson Stem', rgb: [148, 63, 97], v: 16 },
    { id: 54, key: 'crimson_hyphae', name: 'Crimson Hyphae', rgb: [92, 25, 29], v: 16 },
    { id: 55, key: 'warped_nylium', name: 'Warped Nylium', rgb: [22, 126, 134], v: 16 },
    { id: 56, key: 'warped_stem', name: 'Warped Stem', rgb: [58, 142, 140], v: 16 },
    { id: 57, key: 'warped_hyphae', name: 'Warped Hyphae', rgb: [86, 44, 62], v: 16 },
    { id: 58, key: 'warped_wart', name: 'Warped Wart', rgb: [20, 180, 133], v: 16 },
    { id: 59, key: 'deepslate', name: 'Deepslate', rgb: [100, 100, 100], v: 17 },
    { id: 60, key: 'raw_iron', name: 'Raw Iron', rgb: [216, 175, 147], v: 17 },
    { id: 61, key: 'glow_lichen', name: 'Glow Lichen', rgb: [127, 167, 150], v: 17 },
  ];

  /*
   * Block flags:
   *   t: tags used by templates
   *   g: affected by gravity (needs a block below)
   *   s: needs a supporting block below (carpets etc.)
   *   x: expensive / hard to get in survival
   *   v: minimum minor version (16 = 1.16)
   */
  function b(id, name, t, extra) {
    return Object.assign({ id: 'minecraft:' + id, name: name, t: t || [] }, extra || {});
  }

  const BLOCKS = {
    1: [b('grass_block', 'Grass Block', ['natural']), b('slime_block', 'Slime Block', [])],
    2: [
      b('sandstone', 'Sandstone', ['natural']),
      b('birch_planks', 'Birch Planks', ['planks']),
      b('end_stone', 'End Stone', []),
      b('glowstone', 'Glowstone', []),
      b('bone_block', 'Bone Block', []),
      b('sand', 'Sand', ['natural'], { g: true }),
    ],
    3: [b('mushroom_stem', 'Mushroom Stem', []), b('cobweb', 'Cobweb', [])],
    4: [b('redstone_block', 'Block of Redstone', []), b('tnt', 'TNT', [])],
    5: [b('packed_ice', 'Packed Ice', []), b('ice', 'Ice', []), b('blue_ice', 'Blue Ice', [])],
    6: [b('iron_block', 'Block of Iron', [], { x: true })],
    7: [
      b('oak_leaves[persistent=true]', 'Oak Leaves (persistent)', ['natural']),
      b('birch_leaves[persistent=true]', 'Birch Leaves (persistent)', ['natural']),
    ],
    8: [b('snow_block', 'Snow Block', ['natural'])],
    9: [b('clay', 'Clay', ['natural'])],
    10: [
      b('dirt', 'Dirt', ['natural']),
      b('coarse_dirt', 'Coarse Dirt', ['natural']),
      b('granite', 'Granite', ['natural']),
      b('polished_granite', 'Polished Granite', []),
      b('jungle_planks', 'Jungle Planks', ['planks']),
      b('packed_mud', 'Packed Mud', [], { v: 19 }),
    ],
    11: [
      b('cobblestone', 'Cobblestone', ['natural']),
      b('stone', 'Stone', ['natural']),
      b('andesite', 'Andesite', ['natural']),
      b('smooth_stone', 'Smooth Stone', []),
      b('stone_bricks', 'Stone Bricks', []),
      b('gravel', 'Gravel', ['natural'], { g: true }),
    ],
    13: [
      b('oak_planks', 'Oak Planks', ['planks']),
      b('crafting_table', 'Crafting Table', []),
      b('bookshelf', 'Bookshelf', []),
    ],
    14: [
      b('quartz_block', 'Block of Quartz', []),
      b('diorite', 'Diorite', ['natural']),
      b('polished_diorite', 'Polished Diorite', []),
      b('sea_lantern', 'Sea Lantern', []),
      b('target', 'Target', [], { v: 16 }),
    ],
    15: [
      b('acacia_planks', 'Acacia Planks', ['planks']),
      b('terracotta', 'Terracotta', ['terracotta']),
      b('red_sandstone', 'Red Sandstone', ['natural']),
      b('pumpkin', 'Pumpkin', []),
      b('copper_block', 'Block of Copper', [], { v: 17 }),
      b('red_sand', 'Red Sand', ['natural'], { g: true }),
    ],
    16: [b('purpur_block', 'Purpur Block', [])],
    18: [
      b('hay_block', 'Hay Bale', []),
      b('sponge', 'Sponge', [], { x: true }),
      b('bamboo_planks', 'Bamboo Planks', ['planks'], { v: 20 }),
    ],
    19: [b('melon', 'Melon', [])],
    21: [b('tinted_glass', 'Tinted Glass', [], { v: 17 })],
    23: [b('prismarine', 'Prismarine', [])],
    24: [b('mycelium', 'Mycelium', ['natural']), b('amethyst_block', 'Block of Amethyst', [], { v: 17 })],
    26: [
      b('dark_oak_planks', 'Dark Oak Planks', ['planks']),
      b('soul_sand', 'Soul Sand', ['natural']),
      b('soul_soil', 'Soul Soil', ['natural'], { v: 16 }),
    ],
    27: [b('dried_kelp_block', 'Dried Kelp Block', []), b('moss_block', 'Moss Block', ['natural'], { v: 17 })],
    28: [
      b('bricks', 'Bricks', []),
      b('nether_wart_block', 'Nether Wart Block', []),
      b('red_mushroom_block', 'Red Mushroom Block', []),
      b('mangrove_planks', 'Mangrove Planks', ['planks'], { v: 19 }),
      b('shroomlight', 'Shroomlight', [], { v: 16 }),
    ],
    29: [
      b('coal_block', 'Block of Coal', []),
      b('obsidian', 'Obsidian', []),
      b('blackstone', 'Blackstone', ['natural'], { v: 16 }),
      b('basalt', 'Basalt', ['natural'], { v: 16 }),
      b('netherite_block', 'Block of Netherite', [], { x: true, v: 16 }),
    ],
    30: [b('gold_block', 'Block of Gold', [], { x: true }), b('raw_gold_block', 'Block of Raw Gold', [], { x: true, v: 17 })],
    31: [
      b('prismarine_bricks', 'Prismarine Bricks', []),
      b('dark_prismarine', 'Dark Prismarine', []),
      b('diamond_block', 'Block of Diamond', [], { x: true }),
    ],
    32: [b('lapis_block', 'Block of Lapis Lazuli', [], { x: true })],
    33: [b('emerald_block', 'Block of Emerald', [], { x: true })],
    34: [b('spruce_planks', 'Spruce Planks', ['planks']), b('podzol', 'Podzol', ['natural'])],
    35: [
      b('netherrack', 'Netherrack', ['natural']),
      b('nether_bricks', 'Nether Bricks', []),
      b('magma_block', 'Magma Block', []),
    ],
    36: [b('calcite', 'Calcite', ['natural'], { v: 17 }), b('cherry_planks', 'Cherry Planks', ['planks'], { v: 20 })],
    43: [b('tuff', 'Tuff', ['natural'], { v: 17 })],
    44: [b('mud_bricks', 'Mud Bricks', [], { v: 19 })],
    48: [b('dripstone_block', 'Dripstone Block', ['natural'], { v: 17 })],
    52: [b('crimson_nylium', 'Crimson Nylium', ['natural'], { v: 16 })],
    53: [b('crimson_planks', 'Crimson Planks', ['planks'], { v: 16 })],
    54: [b('crimson_hyphae', 'Crimson Hyphae', [], { v: 16 }), b('stripped_crimson_hyphae', 'Stripped Crimson Hyphae', [], { v: 16 })],
    55: [b('warped_nylium', 'Warped Nylium', ['natural'], { v: 16 })],
    56: [b('warped_planks', 'Warped Planks', ['planks'], { v: 16 })],
    57: [b('warped_hyphae', 'Warped Hyphae', [], { v: 16 }), b('stripped_warped_hyphae', 'Stripped Warped Hyphae', [], { v: 16 })],
    58: [b('warped_wart_block', 'Warped Wart Block', [], { v: 16 })],
    59: [
      b('cobbled_deepslate', 'Cobbled Deepslate', ['natural'], { v: 17 }),
      b('polished_deepslate', 'Polished Deepslate', [], { v: 17 }),
      b('deepslate_bricks', 'Deepslate Bricks', [], { v: 17 }),
    ],
    60: [b('raw_iron_block', 'Block of Raw Iron', [], { x: true, v: 17 })],
    61: [b('verdant_froglight', 'Verdant Froglight', [], { v: 19 })],
  };

  // Add the 16 dye colored blocks (wool, carpet, concrete, powder, glass, terracotta).
  DYES.forEach(function (d) {
    const key = d[0], name = d[1], colorId = d[2], terraId = d[3];
    const list = BLOCKS[colorId] || (BLOCKS[colorId] = []);
    const dyed = [
      b(key + '_concrete', name + ' Concrete', ['concrete']),
      b(key + '_wool', name + ' Wool', ['wool']),
      b(key + '_carpet', name + ' Carpet', ['carpet'], { s: true }),
      b(key + '_stained_glass', name + ' Stained Glass', ['glass']),
      b(key + '_concrete_powder', name + ' Concrete Powder', ['powder'], { g: true }),
    ];
    // Dye blocks go first so they are the default choice, except for the
    // colors that already have a nicer natural default (white keeps snow last).
    BLOCKS[colorId] = dyed.concat(list);
    const tlist = BLOCKS[terraId] || [];
    BLOCKS[terraId] = [b(key + '_terracotta', name + ' Terracotta', ['terracotta'])].concat(tlist);
  });

  COLORS.forEach(function (c) {
    c.blocks = BLOCKS[c.id] || [];
    c.shades = SHADE_MULTIPLIERS.map(function (m) {
      return [
        Math.floor((c.rgb[0] * m) / 255),
        Math.floor((c.rgb[1] * m) / 255),
        Math.floor((c.rgb[2] * m) / 255),
      ];
    });
  });

  const COLOR_BY_ID = {};
  COLORS.forEach(function (c) { COLOR_BY_ID[c.id] = c; });

  const SUPPORT_BLOCKS = [
    { id: 'minecraft:cobblestone', name: 'Cobblestone' },
    { id: 'minecraft:stone', name: 'Stone' },
    { id: 'minecraft:netherrack', name: 'Netherrack' },
    { id: 'minecraft:dirt', name: 'Dirt' },
    { id: 'minecraft:glass', name: 'Glass' },
    { id: 'minecraft:cobbled_deepslate', name: 'Cobbled Deepslate', v: 17 },
    { id: 'minecraft:end_stone', name: 'End Stone' },
    { id: 'minecraft:oak_planks', name: 'Oak Planks' },
  ];

  /*
   * Templates. `pick` receives a block and returns true when the block is
   * allowed. For each color the first allowed block becomes the default; a
   * color without an allowed block is disabled.
   * `prefer` optionally orders tags (first matching tag wins).
   */
  const TEMPLATES = [
    {
      id: 'full',
      name: 'Full palette (best quality)',
      desc: 'Every buildable map color with easy-to-place default blocks. Best image quality.',
      pick: function (bl) { return !bl.g && !bl.s; },
      fallback: true,
    },
    {
      id: 'survival',
      name: 'Survival friendly',
      desc: 'Avoids expensive blocks (diamond, gold, emerald, lapis, iron, netherite …).',
      pick: function (bl) { return !bl.x && !bl.g && !bl.s; },
    },
    {
      id: 'wool',
      name: 'Wool only',
      desc: 'The 16 wool colors. Cheap, renewable and easy to farm.',
      pick: function (bl) { return bl.t.indexOf('wool') >= 0; },
    },
    {
      id: 'carpet',
      name: 'Carpet only',
      desc: 'The 16 carpet colors. Supporting blocks are added automatically.',
      pick: function (bl) { return bl.t.indexOf('carpet') >= 0; },
    },
    {
      id: 'concrete',
      name: 'Concrete only',
      desc: 'The 16 concrete colors. Vibrant and solid.',
      pick: function (bl) { return bl.t.indexOf('concrete') >= 0; },
    },
    {
      id: 'terracotta',
      name: 'Terracotta only',
      desc: 'Plain terracotta plus the 16 stained terracotta colors. Muted, earthy tones.',
      pick: function (bl) { return bl.t.indexOf('terracotta') >= 0; },
    },
    {
      id: 'concrete_terracotta',
      name: 'Concrete + Terracotta',
      desc: '33 colors from concrete and terracotta only.',
      pick: function (bl) { return bl.t.indexOf('concrete') >= 0 || bl.t.indexOf('terracotta') >= 0; },
    },
    {
      id: 'wool_terracotta',
      name: 'Wool + Terracotta',
      desc: '33 colors from wool and terracotta only.',
      pick: function (bl) { return bl.t.indexOf('wool') >= 0 || bl.t.indexOf('terracotta') >= 0; },
    },
    {
      id: 'glass',
      name: 'Stained glass only',
      desc: 'The 16 stained glass colors.',
      pick: function (bl) { return bl.t.indexOf('glass') >= 0; },
    },
    {
      id: 'planks',
      name: 'Wood planks only',
      desc: 'All wooden plank colors.',
      pick: function (bl) { return bl.t.indexOf('planks') >= 0; },
    },
    {
      id: 'natural',
      name: 'Natural blocks',
      desc: 'Blocks you can find in nature: dirt, stone, sand, leaves, terracotta …',
      pick: function (bl) { return (bl.t.indexOf('natural') >= 0 || bl.t.indexOf('terracotta') >= 0) && !bl.g; },
    },
    {
      id: 'grayscale',
      name: 'Grayscale',
      desc: 'Only neutral gray colors. Great for black & white photos.',
      colors: [3, 6, 8, 11, 21, 22, 29, 59],
      pick: function (bl) { return !bl.g && !bl.s; },
    },
  ];

  root.MapArtPalette = {
    SHADE_MULTIPLIERS: SHADE_MULTIPLIERS,
    VERSIONS: VERSIONS,
    COLORS: COLORS,
    COLOR_BY_ID: COLOR_BY_ID,
    SUPPORT_BLOCKS: SUPPORT_BLOCKS,
    TEMPLATES: TEMPLATES,
  };
})(typeof self !== 'undefined' ? self : this);
