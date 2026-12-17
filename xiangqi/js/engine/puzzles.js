// Mating puzzles, Red to move. Every position's mate length is proven by an exhaustive
// search in the unit tests (tests/unit/mate-solver.js), independent of the engine.
// `moves` is the number of Red moves needed (plies = 2 * moves - 1).
// p10 onwards come from scripts/gen-puzzles.js: random positions where the mate length is
// exact and the first move is the only one that wins.

export const PUZZLES = [
  { id: 'p1', name: '双车错', moves: 1, fen: '4k4/R8/9/9/9/8R/9/9/9/3K5 w - - 0 1', hint: '一车封住将门，另一车沉底。' },
  { id: 'p2', name: '马后炮', moves: 1, fen: '4k4/9/9/2N6/9/9/4C4/9/9/3K5 w - - 0 1', hint: '马给炮当炮架，同时看住将的去路。' },
  { id: 'p3', name: '白脸将', moves: 2, fen: '3a1k3/4a4/4b4/9/2R6/9/9/4C4/9/3K5 w - - 0 1', hint: '别忘了将帅不能照面。' },
  { id: 'p4', name: '车马联攻', moves: 3, fen: '2bak4/9/9/9/1N7/9/7R1/9/5K3/9 w - - 0 1', hint: '先用车把将赶上去。' },
  { id: 'p5', name: '兵马破士', moves: 3, fen: '5a3/4k4/5aP2/5N3/9/9/9/9/3K5/9 w - - 0 1', hint: '小兵也能当先锋。' },
  { id: 'p6', name: '车炮抽将', moves: 3, fen: '2ba5/3k5/3ab4/4R4/9/4C4/9/9/2C2K3/9 w - - 0 1', hint: '炮先平到将所在的那一路。' },
  { id: 'p7', name: '双马饮泉', moves: 3, fen: '3a5/3k5/3aR4/9/9/9/9/2N2N3/9/3K5 w - - 0 1', hint: '第一步不将军，先让马靠近。' },
  { id: 'p8', name: '双炮夹马', moves: 3, fen: '2bk2C2/2N6/b4a3/9/9/9/9/9/4K4/2C6 w - - 0 1', hint: '远处的炮先回来。' },
  { id: 'p9', name: '车双炮', moves: 3, fen: '9/4ak3/5C3/9/2b3b1p/9/4R4/9/2C6/5K3 w - - 0 1', hint: '炮退一步，让车有路可走。' },
  { id: 'p10', name: '车兵连将', moves: 1, fen: '2b2a3/4a4/5k2b/8P/9/9/9/1R7/9/4K4 w - - 0 1', hint: '一步就能将死，用车。' },
  { id: 'p11', name: '双车连将', moves: 1, fen: '5a2R/5k3/5a2b/9/9/9/9/4K4/9/8R w - - 0 1', hint: '一步就能将死，用车。' },
  { id: 'p12', name: '马车连将', moves: 1, fen: '9/9/3ak4/9/2b5N/1R7/9/5K3/9/9 w - - 0 1', hint: '一步就能将死，用车。' },
  { id: 'p13', name: '双车冷着（一）', moves: 2, fen: '3a2b2/3ka4/8b/9/9/9/9/7R1/9/4K1R2 w - - 0 1', hint: '第一步不将军，先动车。' },
  { id: 'p14', name: '马车冷着（一）', moves: 2, fen: '3a1aN2/9/3k5/9/6b2/9/9/9/R6r1/4K4 w - - 0 1', hint: '第一步不将军，先动车。' },
  { id: 'p15', name: '车炮兵冷着（一）', moves: 2, fen: '5a2P/4ak3/b8/9/9/5C3/9/5KR2/9/9 w - - 0 1', hint: '第一步不将军，先动炮。' },
  { id: 'p16', name: '马双炮冷着（一）', moves: 2, fen: '2ba1a3/9/3k5/N5C2/9/9/3C5/5K3/9/9 w - - 0 1', hint: '第一步帅走到中路，借“将帅不能照面”看住对方的将。' },
  { id: 'p17', name: '马车兵冷着（一）', moves: 2, fen: '6b2/4a4/4k4/9/5P1R1/9/9/3K5/2N6/9 w - - 0 1', hint: '第一步不将军，先动兵。' },
  { id: 'p18', name: '马车兵冷着（二）', moves: 3, fen: '9/4k4/P8/9/2b6/9/8N/2R6/9/5K3 w - - 0 1', hint: '第一步不将军，先动车。' },
  { id: 'p19', name: '马双兵冷着（二）', moves: 3, fen: '3Nk4/9/5P1P1/9/2b6/9/9/9/9/3K5 w - - 0 1', hint: '第一步不将军，先动兵。' },
  { id: 'p20', name: '车炮冷着（二）', moves: 3, fen: '4ka3/4a4/9/9/9/9/5C3/4R4/9/5K3 w - - 0 1', hint: '第一步帅走到中路，借“将帅不能照面”看住对方的将。' },
  { id: 'p21', name: '马炮冷着', moves: 3, fen: '6b2/1C2a4/4bk3/9/9/7N1/9/9/4K4/9 w - - 0 1', hint: '第一步不将军，先动马。' },
  { id: 'p22', name: '车炮冷着（一）', moves: 3, fen: '3k1a3/9/5a3/2C6/9/9/8R/9/5K3/9 w - - 0 1', hint: '第一步帅走到中路，借“将帅不能照面”看住对方的将。' },
  { id: 'p23', name: '马双炮冷着（二）', moves: 3, fen: '9/4k4/9/4N4/6b2/9/9/1C4C2/9/3K5 w - - 0 1', hint: '第一步不将军，先动马。' },
  { id: 'p24', name: '马双兵冷着（一）', moves: 3, fen: '2Pa5/3k5/2PN5/9/9/9/9/3K5/9/9 w - - 0 1', hint: '第一步帅走到中路，借“将帅不能照面”看住对方的将。' },
  { id: 'p25', name: '马车冷着（二）', moves: 3, fen: '9/4k4/3a1a3/9/N4R3/9/9/5K3/9/9 w - - 0 1', hint: '第一步不将军，先动车。' },
  { id: 'p26', name: '双马冷着', moves: 3, fen: '9/9/3k1a3/9/8N/1N7/9/9/9/5K3 w - - 0 1', hint: '第一步不将军，先动马。' },
  { id: 'p27', name: '炮双兵冷着', moves: 3, fen: '4P4/5k3/9/9/3P2C2/9/9/4K4/9/9 w - - 0 1', hint: '第一步不将军，先动兵。' },
  { id: 'p28', name: '马兵冷着', moves: 3, fen: '5k3/9/9/8P/8N/9/9/3K5/9/9 w - - 0 1', hint: '第一步帅走到中路，借“将帅不能照面”看住对方的将。' },
  { id: 'p29', name: '双车冷着（二）', moves: 3, fen: '4k4/4a4/4b3R/9/2R6/9/9/9/1c3K3/9 w - - 0 1', hint: '第一步不将军，先动车。' },
  { id: 'p30', name: '车炮兵冷着（二）', moves: 3, fen: '9/3k5/2r4R1/9/8P/9/9/9/5K3/1C7 w - - 0 1', hint: '第一步不将军，先动车。' }
].sort((a, b) => a.moves - b.moves); // easiest first; ids stay stable for progress
