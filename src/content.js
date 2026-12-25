// 展厅里的文字。想换成自己的作品，从这个文件改起。
//
// EXHIBITS 是每件展品的字：
//   sign 是短名字，写在大屏和手机的目录上；title、badge、desc、tags 写在点开后的说明卡片上；
//   href 是“打开项目”按钮的网址，不写就没有这个按钮；
//   img 和 facts 是展台大屏上的配图和几条要点，图片放在 public/pictures/ 里；
//   panel 是整块写字的展板，rows 每一行是 [小标题, 内容]；
//   video 是视频网址，写了就能点大屏播放（只有 player 能放视频）。
// GROUPS 是分类，在文件最后。

export const EXHIBITS = {
  // 四个展台上的作品，位置见 hall.js 的 BOOTHS。player、hall、guard 的大屏在 hall-art.js 里画，其余用这里的字和图
  player: {
    sign: 'FPGA 播放器',
    title: 'FPGA 数字媒体播放器',
    badge: '竞赛作品',
    desc: '在一块 FPGA（能自己定义内部电路的芯片）开发板上做的播放器：读存储卡里的图片、音乐和字幕，显示到高清屏幕上。三人参赛，由我独立主导，代码主要由 DeepSeek 写、GPT 收尾，拿了全国大学生嵌入式芯片与系统设计竞赛全国总决赛三等奖。台上和大屏都是示意，真机照片在项目页里。',
    tags: ['FPGA', 'Verilog', '存储卡', '高清视频输出'],
    href: 'https://github.com/ruochuawa/fpga-player',
  },
  dialer: {
    sign: '自动拨号机',
    title: '能随便改号码的自动拨号机',
    badge: '数字电路',
    desc: '用计数器、选择芯片和逻辑门搭的，没有单片机：一秒拨一位，数码管显示拨到第几位、这一位是几。号码和位数放在小开关里，换号码不用动电路。电路是自己做的，说明和换号码的脚本由 AI 写。台上是示意模型，大屏是仿真画面。',
    tags: ['74 系列芯片', '没有单片机', 'Proteus 仿真'],
    href: 'https://github.com/ruochuawa/auto-dialer',
    img: '/pictures/dialer-running.webp',
    facts: ['1 到 15 位的号码都能设', '例子号码 12345678901 在仿真里逐位正确，拨完停一拍，再从头来'],
  },
  generator: {
    sign: '函数发生器',
    title: '用八个运放搭的函数发生器',
    badge: '模拟电路',
    desc: '同时输出方波、三角波和正弦波，频率分三档，幅度也能调。全部是模拟电路，没有用专门的波形芯片。方案和电路是自己做的，说明由 AI 整理。台上是示意模型，大屏上是仿真示波器的画面，数字也都来自仿真。',
    tags: ['TL081 运算放大器', '三种波形', 'Multisim 仿真'],
    href: 'https://github.com/ruochuawa/function-generator',
    img: '/pictures/function-generator.webp',
    facts: ['仿真里量到的频率从约 5.8 Hz 到 4.9 kHz', '调幅度基本不影响频率：幅度从 40% 拧到 60%，频率只从约 532 Hz 变到 516 Hz'],
  },
  stars: {
    sign: '星渊模组',
    title: '我的世界冒险模组《星渊》',
    badge: '游戏模组',
    desc: '给《我的世界》1.20.1 加的一条冒险线：从末地继续往下，走进几个新世界，各有自己的生物、建筑、装备和首领。和 Gemini、Claude 合作创作，我定世界观、玩法和数值，代码和素材主要由 AI 生成。还在开发，前两个世界已经成形。',
    tags: ['Java', 'Forge 模组', '脚本生成素材'],
    href: 'https://github.com/ruochuawa/shattered-stars',
    img: '/pictures/xingyuan-rift.webp',
    facts: ['约 70 种生物和首领，49 座建筑，325 个配方', '模组代码约 6.6 万行，中英文文本各 1860 条'],
  },
  companion: {
    sign: '联机伙伴',
    title: '陪我联机玩《我的世界》的 AI 伙伴',
    badge: '游戏伙伴',
    desc: '会进到游戏里跟我一起玩：听得懂中文，能挖矿、合成、盖房、打怪、送东西，没人派活时自己找事做。底子是开源项目 Mindcraft，我在上面改，代码主要由 AI 生成。大屏上的图是用网页查看器画的测试世界，不是游戏截图。',
    tags: ['JavaScript', '大语言模型', '底子是 Mindcraft'],
    href: 'https://github.com/ruochuawa/minecraft-ai-companion',
    img: '/pictures/companion-hut.webp',
    facts: ['照图纸盖 116 块的小屋，每块的位置和朝向都对', '37 组不用开游戏的检查全部通过'],
  },
  hall: {
    sign: '三维展厅',
    title: '你正站着的这座展厅',
    badge: '网页三维',
    desc: '一座能走进去的圆形展馆，打开网页就能看，不用装软件，和 Gemini、Claude 协作完成。建筑用脚本在 Blender（免费三维建模软件）里搭好并算好光影，网页负责倒影、天空、水面、角色和走动。中间的水池能走进去，腿会把水推开、溅起水花。窗前四块展板讲的是它怎么做的。',
    tags: ['three.js', 'Blender', '光影预先算好', '手机有摇杆'],
  },
  guard: {
    sign: '用量守卫',
    title: 'Claude Code 用量守卫',
    badge: '小工具',
    desc: '和 AI 编程助手 Claude Code 的对话太长，容易丢进度。这个小工具画了两条线：到第一条提醒先写交接文档，到第二条直接暂停，换新对话接着做。最早由 GPT 写，Claude 后续修改。左边的量柱演示的就是这个过程。',
    tags: ['Python', 'Claude Code', '自动测试'],
    href: 'https://github.com/ruochuawa/claude-context-guard',
  },
  yours: {
    sign: '换成你的',
    title: '换成你自己的',
    badge: '动手改',
    desc: '把项目下载到自己电脑上，改几处就能变成你的展厅：文字、分类和配图在 src/content.js，播放器、平面图和用量守卫这三块大屏画在 src/hall-art.js，建筑和展品在 blender/build_rotunda.py。',
    tags: ['改文字', '换配图', '换建筑'],
    panel: {
      title: '换成你自己的',
      sub: '改几处，这里就是你的展厅',
      rows: [
        ['改文字', 'src/content.js · 名牌、分类、说明和展板'],
        ['换配图', 'public/pictures/ · 再到 content.js 里改 img'],
        ['换建筑', 'blender/build_rotunda.py · 改完要重新算光影'],
      ],
    },
  },

  // 窗前四块展板，位置见 hall.js 的 WINDOW_BAY
  light: {
    sign: '光影',
    title: '光影是提前算好的',
    badge: '怎么做的',
    desc: '光影在电脑上慢慢算好，存成贴图，网页只负责贴上去，所以不用实时算影子。夜晚和白天各有一套，切换时两套慢慢混合。',
    tags: ['夜晚和白天各一套', '不算实时阴影'],
    panel: {
      title: '光影',
      sub: '提前算好，网页只负责贴上去',
      rows: [
        ['搭建筑', '用脚本在 Blender 里搭好整座馆'],
        ['算光影', '夜晚、白天各算一遍，存成六张贴图'],
        ['拍倒影', '进馆时在正中间拍一圈，留给地面和水面用'],
        ['找位置', '按圆墙和穹顶的形状推算倒影该落在哪'],
        ['换昼夜', '两套光影慢慢混合，不会突然跳变'],
      ],
    },
  },
  load: {
    sign: '下载',
    title: '网慢也要能打开',
    badge: '怎么做的',
    desc: '网络慢的时候最怕一直转圈，不知道是在下还是断了。所以文件由自己写的程序来下：显示进度，断了从断的地方接着下，实在下不动就说清原因。',
    tags: ['断了接着下', '手机少下一些', '先下要用的'],
    panel: {
      title: '下载',
      sub: '网慢也要能打开，打不开要说清原因',
      rows: [
        ['接着下', '断了从断的地方继续，不从头来'],
        ['不傻等', '8 秒没有新数据就断开重连'],
        ['小贴图', '手机用长宽各一半的光影图'],
        ['分批下', '白天的光影进馆后再下，角色用到才下'],
        ['自动降', '画面卡了自动降一点清晰度，顺了再升回去'],
      ],
    },
  },
  walk: {
    sign: '走路',
    title: '走路不打滑',
    badge: '怎么做的',
    desc: '走、跑、冲刺、起跳和落地都是程序算出来的，没有用动作文件。先定好脚踩在哪，再反推腿怎么弯，所以踩在地上的脚不会往前滑。',
    tags: ['先定脚再算腿', '没有用动作文件'],
    panel: {
      title: '走路',
      sub: '动作是算出来的，没有用动作文件',
      rows: [
        ['先定脚', '踩地的脚按行走速度往后退，看起来就没动'],
        ['再算腿', '从脚的位置反推大腿和小腿怎么弯'],
        ['跟速度', '起步、刹车时动作跟着变快变慢'],
        ['不换脚', '走和跑互相切换，接着原来那一步'],
        ['能淌水', '走到水池边会跨进去，腿边的水是实时算的'],
      ],
    },
  },
  figure: {
    sign: '角色',
    title: '角色怎么画成动画片',
    badge: '怎么做的',
    desc: '角色是捏人软件 VRoid 的官方示例 Victoria，已放弃版权。上色、描边、头发裙子怎么飘、裙子不让腿穿出来，是这个项目自己做的。',
    tags: ['分部位上色', '头发会飘', '裙子防穿模'],
    panel: {
      title: '角色',
      sub: '模型是官方示例，画法和动法是自己做的',
      rows: [
        ['分部位', '眼睛、脸、头发、衣服各有一套颜色'],
        ['脸要干净', '脸按球面受光，鼻子边上没有碎阴影'],
        ['眼睛透出', '刘海挡住眼睛时，还能淡淡地看到'],
        ['会飘', '站着有微风，跑起来往后飘，转身往外甩'],
        ['不穿模', '抬腿时把裙子搭到腿上，免得腿穿出来'],
      ],
    },
  },
};

// 分类：前四类是四个展台，键和 hall.js 的 BOOTHS 一致；最后一类是窗前的展板。目录按这个顺序排。
// name 写在展台上方的名牌和目录上，short 是手机目录上的短名字，items 是这一类的展品
export const GROUPS = {
  contest: { name: '竞赛', short: '竞赛', items: ['player'] },
  course: { name: '课程设计', short: '课设', items: ['dialer', 'generator'] },
  game: { name: '游戏', short: '游戏', items: ['stars', 'companion'] },
  site: { name: '网站和工具', short: '网站', items: ['hall', 'guard', 'yours'] },
  how: { name: '展厅怎么做的', short: '做法', items: ['light', 'load', 'walk', 'figure'] },
};
