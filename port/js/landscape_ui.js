// landscape_ui.js -- Noname 960x544 PS Vita Mobile Landscape (nova/woodden) Interactive UI
// Driven by real pocketjs-core (Taffy Flexbox + 60 FPS spring tracks + CJK TextRun)
// + Scheme A FX overlays (quadratic bezier attack arc + 9-slice gold selection glow)
// + Dual-mode controls (front touchscreen + L/R card cycle + D-pad/stick + face buttons).
(function (g) {
	'use strict';

	var P = g.PKProp;
	var B = g.PKBatch;
	var rootId = __nn.pk_root();
	var glowTex = __nn.tex_create_glow();

	// Helper factories building real pocketjs-core nodes
	function makeBox(parent, x, y, w, h, opts) {
		var id = __nn.pk_create(P.VIEW);
		B.setU32(id, P.POS_TYPE, 1); // Absolute
		B.setF32(id, P.INSET_L, x);
		B.setF32(id, P.INSET_T, y);
		B.setF32(id, P.WIDTH, w);
		B.setF32(id, P.HEIGHT, h);
		if (opts) {
			if (opts.bg !== undefined) B.setColor(id, P.BG_COLOR, opts.bg);
			if (opts.gradFrom !== undefined && opts.gradTo !== undefined) {
				B.setColor(id, P.GRAD_FROM, opts.gradFrom);
				B.setColor(id, P.GRAD_TO, opts.gradTo);
				B.setU32(id, P.GRAD_DIR, opts.gradDir !== undefined ? opts.gradDir : 1);
			}
			if (opts.radius) B.setF32(id, P.RADIUS, opts.radius);
			if (opts.borderColor !== undefined) {
				B.setColor(id, P.BORDER_COLOR, opts.borderColor);
				B.setF32(id, P.BORDER_WIDTH, opts.borderWidth || 1);
			}
			if (opts.flexRow) {
				B.setU32(id, P.FLEX_DIR, 0);
				B.setU32(id, P.ALIGN, 1);
			}
			if (opts.gap) B.setF32(id, P.GAP, opts.gap);
			if (opts.padL) B.setF32(id, P.PAD_L, opts.padL);
			if (opts.overflowHidden) B.setU32(id, P.OVERFLOW, 1);
		}
		B.insert(parent, id, 0);
		return id;
	}

	function makeText(parent, x, y, w, h, str, slot, color, align) {
		var id = __nn.pk_create(P.TEXT);
		B.setU32(id, P.POS_TYPE, 1);
		B.setF32(id, P.INSET_L, x);
		B.setF32(id, P.INSET_T, y);
		B.setF32(id, P.WIDTH, w);
		B.setF32(id, P.HEIGHT, h);
		B.setU32(id, P.FONT_SLOT, slot);
		B.setColor(id, P.TEXT_COLOR, color);
		if (align !== undefined) B.setU32(id, P.TEXT_ALIGN, align);
		__nn.pk_set_text(id, str);
		B.insert(parent, id, 0);
		return id;
	}

	// --- 1. Woodden table background (960x544) ----------------------------------
	var arenaBg = makeBox(rootId, 0, 0, 960, 544, {
		gradFrom: 0xff2b2118, gradTo: 0xff19130e, gradDir: 1
	});

	// --- 2. Top System Bar (ui.system: 960x28) ----------------------------------
	var sysBar = makeBox(arenaBg, 0, 0, 960, 28, {
		gradFrom: 0xe6201912, gradTo: 0xd8120e0a, gradDir: 1,
		borderColor: 0x66c9a25e, borderWidth: 1
	});
	makeText(sysBar, 10, 5, 220, 20, '无名杀 PS Vita · 横屏60FPS', 1, 0xfff5dfb0, 0);
	makeText(sysBar, 310, 5, 340, 20, '身份模式 8人局 · 牌堆 98 · 第1轮', 0, 0xffd8ccb4, 1);
	makeText(sysBar, 740, 5, 210, 20, '[L/R]切牌 [○/×]出牌 [START]菜单', 5, 0xffb8aa90, 2);

	// --- 3. 7 Surrounding AI Seats (nova/mobile 8-player perimeter layout) ------
	// Includes rare Three Kingdoms Hanzi to exercise hybrid CJK font pipeline
	var KINGDOM = {
		wei: { c0: 0xff264c7d, c1: 0xff162c4a, tag: '魏' },
		shu: { c0: 0xff8c2d23, c1: 0xff4d1712, tag: '蜀' },
		wu:  { c0: 0xff26663d, c1: 0xff133821, tag: '吴' },
		qun: { c0: 0xff75632a, c1: 0xff423716, tag: '群' }
	};

	var seatsData = [
		{ name: '荀彧',   k: 'wei', role: '忠', hp: 3, maxHp: 3, cards: 4, x: 14,  y: 190 },
		{ name: '张郃',   k: 'wei', role: '反', hp: 4, maxHp: 4, cards: 4, x: 140, y: 36  },
		{ name: '甄宓',   k: 'wei', role: '反', hp: 3, maxHp: 3, cards: 3, x: 280, y: 36  },
		{ name: '曹叡',   k: 'wei', role: '主', hp: 4, maxHp: 4, cards: 5, x: 424, y: 36  },
		{ name: '诸葛亮', k: 'shu', role: '内', hp: 3, maxHp: 3, cards: 4, x: 568, y: 36  },
		{ name: '周瑜',   k: 'wu',  role: '反', hp: 3, maxHp: 3, cards: 5, x: 708, y: 36  },
		{ name: '吕布',   k: 'qun', role: '忠', hp: 4, maxHp: 4, cards: 4, x: 834, y: 190 }
	];

	var seatNodes = [];
	for (var si = 0; si < seatsData.length; si++) {
		var sd = seatsData[si];
		var kd = KINGDOM[sd.k];
		var card = makeBox(arenaBg, sd.x, sd.y, 112, 150, {
			gradFrom: kd.c0, gradTo: kd.c1, gradDir: 1,
			radius: 6, borderColor: 0xffc8a45d, borderWidth: 1
		});
		// Portrait area
		makeBox(card, 4, 4, 104, 92, {
			gradFrom: 0x44000000, gradTo: 0x99000000, gradDir: 1, radius: 4
		});
		// General name + kingdom + role badge
		makeText(card, 8, 8, 72, 24, sd.name, 3, 0xfffff3d6, 0);
		var badge = makeBox(card, 84, 6, 22, 22, { bg: 0xcc1a120a, radius: 4, borderColor: 0xffe0b868, borderWidth: 1 });
		makeText(badge, 0, 2, 22, 18, sd.role, 1, 0xffffd873, 1);
		// HP pips
		for (var hi = 0; hi < sd.maxHp; hi++) {
			makeBox(card, 8 + hi * 16, 102, 12, 12, {
				bg: hi < sd.hp ? 0xff4bd159 : 0xff403630,
				radius: 6, borderColor: 0xff1c1610, borderWidth: 1
			});
		}
		// Hand count bubble
		var cntBox = makeBox(card, 84, 98, 22, 20, { bg: 0xff8b261d, radius: 4 });
		makeText(cntBox, 0, 1, 22, 18, String(sd.cards), 1, 0xffffffff, 1);
		// Equip strip placeholder
		makeBox(card, 4, 122, 104, 22, { bg: 0x88140f0b, radius: 3 });
		makeText(card, 8, 124, 96, 18, kd.tag + ' · 装备区', 5, 0xffcfc0a4, 0);
		seatNodes.push({ id: card, data: sd });
	}

	// --- 4. Central Discard/Play Display Stage ----------------------------------
	var playZone = makeBox(arenaBg, 280, 210, 400, 134, {
		bg: 0x330d0a07, radius: 10, borderColor: 0x44c9a25e, borderWidth: 1
	});
	makeText(playZone, 0, 56, 400, 22, '中央出牌展示区 · 触摸或按 ○/× 出牌', 1, 0x99e0d2b6, 1);

	// --- 5. Floating Control Bar (ui.control: above hand cards) -----------------
	var ctrlBar = makeBox(arenaBg, 260, 360, 440, 36, {
		bg: 0xbb1b140d, radius: 8, borderColor: 0x99d4af63, borderWidth: 1
	});
	var btnConfirm = makeBox(ctrlBar, 16, 4, 110, 28, {
		gradFrom: 0xffa63726, gradTo: 0xff6e1f14, gradDir: 1, radius: 5, borderColor: 0xfff0c878, borderWidth: 1
	});
	makeText(btnConfirm, 0, 4, 110, 20, '确定出牌', 2, 0xfffff6de, 1);

	var btnCancel = makeBox(ctrlBar, 142, 4, 100, 28, {
		gradFrom: 0xff4a4339, gradTo: 0xff2b2620, gradDir: 1, radius: 5, borderColor: 0xffa89982, borderWidth: 1
	});
	makeText(btnCancel, 0, 4, 100, 20, '取消', 2, 0xffe8dfd0, 1);

	var btnSkill = makeBox(ctrlBar, 258, 4, 166, 28, {
		gradFrom: 0xff2d6644, gradTo: 0xff1a3f28, gradDir: 1, radius: 5, borderColor: 0xff8ce0a8, borderWidth: 1
	});
	makeText(btnSkill, 0, 4, 166, 20, '发动【武圣】', 2, 0xffe9ffef, 1);

	// --- 6. Bottom Local Player Zone (ui.me: 960x140) ---------------------------
	var meBar = makeBox(arenaBg, 0, 404, 960, 140, {
		gradFrom: 0xe6241b13, gradTo: 0xf5140f0a, gradDir: 1,
		borderColor: 0x99c9a25e, borderWidth: 1
	});

	// Left: Equip & Judge zone (154px)
	var equipZone = makeBox(meBar, 6, 8, 146, 124, {
		bg: 0xaa17110c, radius: 6, borderColor: 0x66c9a25e, borderWidth: 1
	});
	var equips = ['♠ 青龙偃月刀 (3)', '♣ 八卦阵', '♥ 赤兔 (-1)', '♦ 的卢 (+1)'];
	for (var ei = 0; ei < equips.length; ei++) {
		var er = makeBox(equipZone, 6, 8 + ei * 28, 134, 24, {
			bg: 0xcc2c2218, radius: 4, borderColor: 0x55d4af63, borderWidth: 1
		});
		makeText(er, 6, 3, 122, 18, equips[ei], 5, 0xfff0e2c6, 0);
	}

	// Center: Overlapping Hand Cards (ui.handcards1: 660px)
	var handCardsData = [
		{ name: '杀',   suit: '♥', num: '10', color: 0xffd94136, desc: '基本牌' },
		{ name: '火杀', suit: '♦', num: '4',  color: 0xffe85c2a, desc: '火属性' },
		{ name: '闪',   suit: '♦', num: '2',  color: 0xffd94136, desc: '基本牌' },
		{ name: '桃',   suit: '♥', num: '7',  color: 0xffd94136, desc: '回复体力' },
		{ name: '顺手牵羊', suit: '♠', num: '3', color: 0xff303030, desc: '锦囊牌' },
		{ name: '铁索连环', suit: '♣', num: 'J', color: 0xff303030, desc: '锦囊牌' },
		{ name: '无懈可击', suit: '♠', num: 'K', color: 0xff303030, desc: '锦囊牌' }
	];

	var selectedIdx = 0;
	var targetSeatIdx = 3; // Aim at 曹叡 (主公) by default
	var handNodes = [];

	for (var ci = 0; ci < handCardsData.length; ci++) {
		var hc = handCardsData[ci];
		var cx = 164 + ci * 92;
		var cy = (ci === selectedIdx) ? -14 : 8;
		var cn = makeBox(meBar, cx, cy, 86, 122, {
			gradFrom: 0xfff5ead0, gradTo: 0xffdfd0ad, gradDir: 1,
			radius: 6, borderColor: 0xff5a462c, borderWidth: 2
		});
		makeText(cn, 6, 4, 40, 20, hc.suit + hc.num, 2, hc.color, 0);
		makeText(cn, 4, 42, 78, 24, hc.name, 2, 0xff221912, 1);
		makeText(cn, 4, 92, 78, 18, hc.desc, 5, 0xff5e4d3a, 1);
		handNodes.push({ id: cn, x: cx, y: cy, data: hc });
	}

	// Right: Local General Card (关羽, 130px)
	var meCard = makeBox(meBar, 824, 6, 128, 128, {
		gradFrom: 0xff8c2d23, gradTo: 0xff47140f, gradDir: 1,
		radius: 6, borderColor: 0xfff5cb70, borderWidth: 2
	});
	makeText(meCard, 8, 8, 86, 24, '界关羽', 3, 0xfffff3d6, 0);
	makeText(meCard, 8, 36, 112, 18, '蜀 · 反贼', 1, 0xffffd873, 0);
	for (var mhp = 0; mhp < 4; mhp++) {
		makeBox(meCard, 10 + mhp * 22, 98, 16, 16, {
			bg: 0xff4bd159, radius: 8, borderColor: 0xff1c1610, borderWidth: 1
		});
	}

	function selectCard(newIdx) {
		if (newIdx < 0) newIdx = handNodes.length - 1;
		if (newIdx >= handNodes.length) newIdx = 0;
		if (newIdx === selectedIdx) return;
		var prev = handNodes[selectedIdx];
		var next = handNodes[newIdx];
		// 60 FPS native pocketjs-core spring lift/drop animation!
		B.animate(prev.id, P.INSET_T, 8, 180, P.EASE_SPRING);
		B.animate(next.id, P.INSET_T, -14, 180, P.EASE_SPRING);
		selectedIdx = newIdx;
	}

	// --- 7. Main 60 FPS Frame Handler -------------------------------------------
	var frameCounter = 0;
	var fxBuf = __nn.fx_buf;

	g.__nnFrame = function () {
		g.__nnBeginFrameBudget();
		g.__nnRunTimers();
		g.__nnRunRAF(__nn.now());

		var inp = __nn.input_buf;
		var pressed = inp[1] | 0;
		var touchPressed = inp[4] | 0;
		var tx = inp[6] | 0;
		var ty = inp[7] | 0;
		var lsPressed = inp[9] | 0;

		// Dual-mode input: L/R or D-pad/Left-stick switches hand cards; touch taps directly
		if ((pressed & (1 << 8)) || (pressed & (1 << 6)) || (lsPressed & (1 << 6))) {
			selectCard(selectedIdx - 1);
		}
		if ((pressed & (1 << 9)) || (pressed & (1 << 7)) || (lsPressed & (1 << 7))) {
			selectCard(selectedIdx + 1);
		}
		if (pressed & (1 << 4)) targetSeatIdx = (targetSeatIdx + 1) % seatNodes.length;
		if (pressed & (1 << 5)) targetSeatIdx = (targetSeatIdx + seatNodes.length - 1) % seatNodes.length;

		if (touchPressed) {
			var hit = __nn.pk_hit_test(tx, ty);
			for (var i = 0; i < handNodes.length; i++) {
				if (hit === handNodes[i].id) { selectCard(i); break; }
			}
			for (var s = 0; s < seatNodes.length; s++) {
				if (hit === seatNodes[s].id) { targetSeatIdx = s; break; }
			}
		}

		// Commit batched pocketjs-core mutations in ONE crossing
		B.flush();

		// Scheme A FX overlay: 9-slice gold halo on selected card + quadratic bezier attack arc
		var fxCount = 0;
		var sel = handNodes[selectedIdx];
		var selRect = __nn.pk_layout_of(sel.id);
		if (selRect && glowTex >= 0) {
			var o = fxCount * 12;
			fxBuf[o + 0] = 2; // 9-slice glow
			fxBuf[o + 1] = glowTex;
			fxBuf[o + 2] = ((selRect[0] - 8) * 16) | 0;
			fxBuf[o + 3] = ((selRect[1] - 8) * 16) | 0;
			fxBuf[o + 4] = ((selRect[2] + 16) * 16) | 0;
			fxBuf[o + 5] = ((selRect[3] + 16) * 16) | 0;
			fxBuf[o + 6] = (14 * 16) | 0;
			fxBuf[o + 7] = 0xffffd85a | 0;
			fxBuf[o + 8] = 1; // additive glow
			fxCount++;
		}

		var tgt = seatNodes[targetSeatIdx];
		var sx = 888, sy = 458;
		var ex = tgt.data.x + 56, ey = tgt.data.y + 75;
		var cx = (sx + ex) * 0.5, cy = (sy + ey) * 0.5 - 55 + Math.sin(frameCounter * 0.08) * 6;
		{
			var o2 = fxCount * 12;
			fxBuf[o2 + 0] = 1; // quadratic bezier strip
			fxBuf[o2 + 1] = (sx * 16) | 0;
			fxBuf[o2 + 2] = (sy * 16) | 0;
			fxBuf[o2 + 3] = (cx * 16) | 0;
			fxBuf[o2 + 4] = (cy * 16) | 0;
			fxBuf[o2 + 5] = (ex * 16) | 0;
			fxBuf[o2 + 6] = (ey * 16) | 0;
			fxBuf[o2 + 7] = (4.5 * 16) | 0;
			fxBuf[o2 + 8] = 0x55ff5a30 | 0;
			fxBuf[o2 + 9] = 0xffffd85a | 0;
			fxBuf[o2 + 10] = 20;
			fxBuf[o2 + 11] = 1; // additive blend
			fxCount++;
		}
		__nn.fx_commit(fxCount);
		frameCounter++;
	};

	B.flush();
	__nn.log('landscape_ui: 960x544 Noname mobile landscape mounted (7 AI seats, 7 hand cards, pocketjs-core + FX)');
})(globalThis);
