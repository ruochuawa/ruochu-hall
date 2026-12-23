// 角色的配置。换成别的 VRM 模型时改这里；换之前先看清模型的授权能不能公开放。
export const CHARACTER = {
  name: 'Victoria',
  url: '/models/open/victoria.vrm', // 捏人软件 VRoid 的官方示例，已放弃版权（CC0）
  height: 1.6, // 站直的高度，米
  facing: Math.PI, // 模型转多少才是背对镜头

  // 裙骨的名字：strand 是第几串，row 是这一串里第几节（见 skirt-legs.js）
  skirt: /^J_Sec_(?<strand>[LR]_Skirt[A-Za-z]+)(?<row>\d)$/,

  // 哪些骨头跟着风动：kind 是飘法，gain 是风力倍数。这个模型的骨头回弹力小，风大了一跑就被吹平
  wind(bone) {
    if (/Bust/.test(bone)) return null;
    if (/Skirt/.test(bone)) return { kind: 'skirt', gain: 0.3 };
    if (/Sleeve/.test(bone)) return { kind: 'hair', gain: 0.15 };
    return { kind: 'hair', gain: 0.22 };
  },

  look: {
    // 材质名对应哪个部位，都对不上的算衣服
    parts: { iris: /^(iris|eye(white|highlight|extra))$/, lash: /^(lash|eyeline|brow)$/, mouth: /^mouth$/, face: /^face$/, skin: /^body$/, hair: /^hair/ },
    // 浅色衣服和浅金色头发：阴影要淡，描边用同色系的深色，不然发灰
    hair: { outline: 0x8a6250, color: 0xffffff, shade: 0xe6d2d8, matcap: 0x1c1a18, rim: 0x2a2422, emissive: 0xffffff, glow: 0.4 },
    cloth: { outline: 0x6a4458, color: 0xffffff, shade: 0xdccfea, matcap: 0x0c0b0c, rim: 0x201c24, emissive: 0xffffff, glow: 0.4 },
  },
};
