import { BED, BRICK, CAMPFIRE, COMPOSTER_BASE, TRAMPOLINE, BELL, HIVE_BASE, CHEST, DIRT, FLOWER_BLUE, FLOWER_RED, FLOWER_YELLOW, STAINED_BLUE, STAINED_RED, STAINED_YELLOW, GLASS, IRON_ORE, LEAVES, LOG, PLANKS, SAND, SANDSTONE, STONE, TORCH } from './blocks.js';
import {
  APPLE, BERRIES, BREAD, BUCKET, COAL, IRON_INGOT, IRON_PICKAXE, PIE, STICK, STONE_AXE, STONE_HOE, STONE_PICKAXE, STONE_SHOVEL, WHEAT,
  RAW_MEAT, COOKED_MEAT, DUCK_EGG, EGG_PANCAKE, DOOR_ITEM, LADDER_ITEM, SCALE, SCALE_ARMOR, IRON_ARMOR, FISHING_ROD, RAW_FISH, GOLDFIN, COOKED_FISH, BOAT, EMPTY_JAR, SLINGSHOT, PEBBLE, SIGN_ITEM, SWEET_POTATO, ROAST_SWEET_POTATO, addItem, countOf, takeItem,
} from './items.js';

// 合成配方：不用摆位置，材料够就能合成
export const RECIPES = [
  { id: 'planks', inputs: [[LOG, 1]], output: [PLANKS, 4], hint: '砍树得到原木' },
  { id: 'sticks', inputs: [[PLANKS, 2]], output: [STICK, 4] },
  { id: 'torch', inputs: [[STICK, 1], [COAL, 1]], output: [TORCH, 4], hint: '煤炭在地下的石头里找' },
  { id: 'glass', inputs: [[SAND, 2], [COAL, 1]], output: [GLASS, 2], hint: '用煤炭把沙子烧成玻璃' },
  { id: 'stainedRed', inputs: [[GLASS, 4], [FLOWER_RED, 1]], output: [STAINED_RED, 4], hint: '红铃花长在平原和森林的草地上' },
  { id: 'stainedBlue', inputs: [[GLASS, 4], [FLOWER_BLUE, 1]], output: [STAINED_BLUE, 4], hint: '蓝星花长在平原和森林的草地上' },
  { id: 'stainedYellow', inputs: [[GLASS, 4], [FLOWER_YELLOW, 1]], output: [STAINED_YELLOW, 4], hint: '黄绒菊长在平原和森林的草地上' },
  { id: 'emptyJar', inputs: [[GLASS, 1]], output: [EMPTY_JAR, 2], hint: '晚上平原和森林的花草上有萤火虫，选着空瓶对着它右键就能装进去' },
  { id: 'beehive', inputs: [[PLANKS, 6], [FLOWER_YELLOW, 1]], output: [HIVE_BASE, 1], hint: '放在花多的地方（5 格以内），白天蜜蜂会去采蜜；装满以后拿空瓶右键装蜂蜜' },
  { id: 'composter', inputs: [[PLANKS, 5], [STICK, 2]], output: [COMPOSTER_BASE, 1], hint: '右键往里放树叶、麦种、花、小麦这些，攒满了出肥料；肥料让小麦、树苗马上长，撒在草地上会开花' },
  { id: 'trampoline', inputs: [[PLANKS, 2], [STICK, 4], [WHEAT, 5]], output: [TRAMPOLINE, 1], hint: '跳上去会弹起来，按住跳弹得更高（大约 3 格半），落在上面不会摔伤；按住 C 落上去就不弹' },
  { id: 'bell', inputs: [[IRON_INGOT, 2], [STICK, 4]], output: [BELL, 1], hint: '立在方块上；夜影走到 12 格内会自己响，告诉你它在哪边；右键敲一下，8 格内的夜影吓跑 4 秒' },
  { id: 'campfire', inputs: [[LOG, 3], [STICK, 3], [COAL, 1]], output: [CAMPFIRE, 1], hint: '放在方块上，右键把生肉、生鱼、红薯放上去烤（不用煤炭）；夜影不敢靠近' },
  { id: 'brick', inputs: [[DIRT, 2], [SAND, 1], [COAL, 1]], output: [BRICK, 2], hint: '泥和沙子烧成砖' },
  { id: 'sandstone', inputs: [[SAND, 4]], output: [SANDSTONE, 1], hint: '沙漠里沙子下面也挖得到砂岩' },
  { id: 'bed', inputs: [[PLANKS, 3], [LEAVES, 4]], output: [BED, 1], hint: '晚上睡一觉就天亮；睡过的床就是重生点' },
  { id: 'chest', inputs: [[PLANKS, 8]], output: [CHEST, 1], hint: '右键打开，能存东西' },
  { id: 'door', inputs: [[PLANKS, 6]], output: [DOOR_ITEM, 1], hint: '两格高，右键开关；关着的门夜影进不来' },
  { id: 'sign', inputs: [[PLANKS, 3], [STICK, 1]], output: [SIGN_ITEM, 2], hint: '立在方块上，能写四行字；右键改字' },
  { id: 'ladder', inputs: [[STICK, 7]], output: [LADDER_ITEM, 3], hint: '贴在墙上，往前走或跳就能往上爬' },
  { id: 'boat', inputs: [[PLANKS, 5]], output: [BOAT, 1], hint: '放到快捷栏最后一格，对着水右键放下；右键坐上去，C 下船' },
  { id: 'stonePickaxe', inputs: [[STONE, 3], [STICK, 2]], output: [STONE_PICKAXE, 1], hint: '挖石头、矿石快 4 倍，挖铁矿石必须有镐' },
  { id: 'stoneShovel', inputs: [[STONE, 1], [STICK, 2]], output: [STONE_SHOVEL, 1], hint: '挖泥土、沙子快 4 倍' },
  { id: 'stoneAxe', inputs: [[STONE, 3], [STICK, 2]], output: [STONE_AXE, 1], hint: '砍木头、树叶快 4 倍' },
  { id: 'stoneHoe', inputs: [[STONE, 2], [STICK, 2]], output: [STONE_HOE, 1], hint: '有了锄头，用麦种对着草地或泥土右键就能翻土种地' },
  { id: 'ironIngot', inputs: [[IRON_ORE, 1], [COAL, 1]], output: [IRON_INGOT, 1], hint: '铁矿石在更深的地下，要用镐挖' },
  { id: 'ironPickaxe', inputs: [[IRON_INGOT, 3], [STICK, 2]], output: [IRON_PICKAXE, 1], hint: '挖石头、矿石快 8 倍' },
  { id: 'scaleArmor', inputs: [[SCALE, 6]], output: [SCALE_ARMOR, 1], hint: '鳞片从沙漠里的沙丘蜥身上来；被咬、被撞、被扎少受 25% 伤害' },
  { id: 'ironArmor', inputs: [[IRON_INGOT, 5]], output: [IRON_ARMOR, 1], hint: '被咬、被撞、被扎少受 45% 伤害（放在背包里就自动穿上）' },
  { id: 'fishingRod', inputs: [[STICK, 3], [WHEAT, 2]], output: [FISHING_ROD, 1], hint: '麦秆搓成钓线。放到快捷栏最后一格，对着水右键抛竿' },
  { id: 'slingshot', inputs: [[STICK, 2], [WHEAT, 3]], output: [SLINGSHOT, 1], hint: '放到快捷栏最后一格，右键把石子射出去，打夜影、打猎都行' },
  { id: 'pebble', inputs: [[STONE, 1]], output: [PEBBLE, 4], hint: '弹弓的子弹；射出去碰到方块就没了' },
  { id: 'bucket', inputs: [[IRON_INGOT, 3]], output: [BUCKET, 1], hint: '空桶对着水能装水，水桶能把水倒到别处' },
  { id: 'bread', inputs: [[WHEAT, 3]], output: [BREAD, 1], hint: '小麦要自己种：草方块里挖麦种，种在耕地上' },
  { id: 'roastSweetPotato', inputs: [[SWEET_POTATO, 2], [COAL, 1]], output: [ROAST_SWEET_POTATO, 2], hint: '红薯挖草地偶尔能挖到，种在耕地上能收好几个；放在篝火上烤不用煤炭' },
  { id: 'cookedMeat', inputs: [[RAW_MEAT, 2], [COAL, 1]], output: [COOKED_MEAT, 2], hint: '生肉从动物身上来：绒耳兔、鬃毛野猪、圆圆鸭' },
  { id: 'cookedFish', inputs: [[RAW_FISH, 2], [COAL, 1]], output: [COOKED_FISH, 2], hint: '用钓竿在平静的水里钓鱼' },
  { id: 'cookedGoldfin', inputs: [[GOLDFIN, 1], [COAL, 1]], output: [COOKED_FISH, 2], hint: '金鳍鱼比较少见，一条能烤出两份' },
  { id: 'eggPancake', inputs: [[DUCK_EGG, 2], [WHEAT, 1], [COAL, 1]], output: [EGG_PANCAKE, 2], hint: '鸭蛋是圆圆鸭下在地上的，捡起来就行' },
  { id: 'pie', inputs: [[APPLE, 2], [BERRIES, 3], [COAL, 1]], output: [PIE, 1], hint: '苹果从树叶里来，野莓从草方块里挖；一个果派顶 5 个鸡腿' },
];

// 工具只做一把就够（背包里已经有了就不能再做）
const SINGLE = new Set([STONE_PICKAXE, STONE_SHOVEL, STONE_AXE, IRON_PICKAXE, STONE_HOE, SCALE_ARMOR, IRON_ARMOR, FISHING_ROD, SLINGSHOT]);
export function isSingle(recipe) {
  return SINGLE.has(recipe.output[0]);
}

// 现在的材料最多能合成几次
export function maxCrafts(inv, recipe) {
  if (isSingle(recipe)) {
    if (countOf(inv, recipe.output[0]) > 0) return 0;
    return recipe.inputs.every(([id, need]) => countOf(inv, id) >= need) ? 1 : 0;
  }
  let n = Infinity;
  for (const [id, need] of recipe.inputs) n = Math.min(n, Math.floor(countOf(inv, id) / need));
  return n;
}

// 合成 times 次（材料不够就尽量多做），返回实际合成的次数
export function craft(inv, recipe, times = 1) {
  const n = Math.min(times, maxCrafts(inv, recipe));
  if (n <= 0) return 0;
  for (const [id, need] of recipe.inputs) takeItem(inv, id, need * n);
  addItem(inv, recipe.output[0], recipe.output[1] * n);
  return n;
}
