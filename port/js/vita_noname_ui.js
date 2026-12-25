// vita_noname_ui.js -- High-Fidelity Ten-Year Anniversary x Shousha Left-Hand UI Projector
// Runs directly on Scheme A (pocketjs-core Rust staticlib + QuickJS-ng + 2048x1344 GPU UI Atlas
// + 273 Ten-Year ink-wash cards + 3 animated mascots + 31 Spine-baked VFX sheets + dual shousha/xinwei fonts).
(function (g) {
	'use strict';

	var P = g.PKProp;
	var B = g.PKBatch;

	// Upstream Noname click dispatchers (shared by UI + automated E2E suites)
	function resetClickFlags(nn) {
		if (nn && nn._status) {
			nn._status.clicked = false;
			nn._status.dragged = false;
			nn._status.justdragged = false;
		}
	}
	function findConfirmBtn(ui, link, allowDisabled) {
		if (!ui || !ui.confirm || !ui.confirm.childNodes) return null;
		if (ui.confirm.classList && (ui.confirm.classList.contains('hidden') || ui.confirm.classList.contains('removing'))) return null;
		if (!allowDisabled && ui.confirm.classList && ui.confirm.classList.contains('disabled')) return null;
		for (var i = 0; i < ui.confirm.childNodes.length; i++) {
			var c = ui.confirm.childNodes[i];
			if (!c || c.link !== link) continue;
			if (c.classList && (c.classList.contains('hidden') || c.classList.contains('removing'))) continue;
			if (!allowDisabled && c.classList && c.classList.contains('disabled')) continue;
			return c;
		}
		return null;
	}
	function dispatchDomClick(node, nn) {
		if (!node || typeof node.dispatchEvent !== 'function') return;
		var evtName = (nn && nn.lib && nn.lib.config && nn.lib.config.touchscreen) ? 'touchend' : 'click';
		resetClickFlags(nn);
		var hasPtrUp = !!(node._listeners && node._listeners.pointerup && node._listeners.pointerup.length > 0);
		if (hasPtrUp) {
			var pEv = new Event('pointerup', { bubbles: true, cancelable: true });
			pEv.isPrimary = true;
			pEv.button = 0;
			node.dispatchEvent(pEv);
		}
		var domEv = new Event(evtName, { bubbles: true, cancelable: true });
		if (evtName === 'touchend') {
			domEv.touches = [];
			domEv.changedTouches = [{ clientX: 0, clientY: 0 }];
			domEv.targetTouches = [];
		}
		node.dispatchEvent(domEv);
		resetClickFlags(nn);
	}
	function dispatchConfirmBtn(nn, btn, link) {
		if (!nn || !nn.ui || !nn.ui.click) return false;
		var target = btn || findConfirmBtn(nn.ui, link, false);
		if (!target) return false;
		if (target.classList && (target.classList.contains('disabled') || target.classList.contains('hidden') || target.classList.contains('removing'))) return false;
		if (target.parentNode && target.parentNode.classList && (target.parentNode.classList.contains('disabled') || target.parentNode.classList.contains('hidden') || target.parentNode.classList.contains('removing'))) return false;
		resetClickFlags(nn);
		if (target.parentNode && typeof target.parentNode.custom === 'function' && typeof nn.ui.click.control === 'function') {
			target.parentNode._doubleclick = false;
			if (nn.ui.control && nn.ui.control.classList && nn.ui.control.classList.contains('hidden') && typeof nn.ui.control.show === 'function') {
				try { nn.ui.control.show(); } catch (e) {}
			}
			nn.ui.click.control.call(target);
		} else if (link === 'ok' && typeof nn.ui.click.ok === 'function') {
			nn.ui.click.ok.call(nn.ui.click, target.parentNode ? target : undefined);
		} else if (link === 'cancel' && typeof nn.ui.click.cancel === 'function') {
			nn.ui.click.cancel.call(nn.ui.click, target.parentNode ? target : undefined);
		}
		resetClickFlags(nn);
		return true;
	}
	g.__nnClick = {
		card: function (node) {
			var nn = g.__noname;
			if (!nn || !nn.ui || !nn.ui.click || !node) return;
			resetClickFlags(nn);
			// Pass `'popequip'` so upstream mobile layout NEVER spawns an invisible DOM `ui.intro` + `game.pause2()` when clicking equip cards (e.g. 贯石斧)!
			if (typeof nn.ui.click.card === 'function') nn.ui.click.card.call(node, 'popequip');
			resetClickFlags(nn);
		},
		target: function (node) {
			var nn = g.__noname;
			if (!nn || !nn.ui || !nn.ui.click || !node) return;
			resetClickFlags(nn);
			if (typeof nn.ui.click.target === 'function') nn.ui.click.target.call(node);
			resetClickFlags(nn);
		},
		button: function (node) {
			var nn = g.__noname;
			if (!nn || !nn.ui || !nn.ui.click || !node) return;
			resetClickFlags(nn);
			if (node.classList) node.classList.remove('nodisplay');
			if (node.style && node.style.display === 'none') node.style.display = '';
			if (typeof nn.ui.click.button === 'function') nn.ui.click.button.call(node);
			resetClickFlags(nn);
		},
		control: function (node) {
			var nn = g.__noname;
			if (!nn || !nn.ui || !nn.ui.click || !node) return;
			if (node.classList && node.classList.contains('disabled')) return;
			if (node.parentNode) node.parentNode._doubleclick = false;
			if (nn.ui.control && nn.ui.control.classList && nn.ui.control.classList.contains('hidden') && typeof nn.ui.control.show === 'function') {
				try { nn.ui.control.show(); } catch (e) {}
			}
			resetClickFlags(nn);
			if (typeof nn.ui.click.control === 'function') nn.ui.click.control.call(node);
			resetClickFlags(nn);
		},
		dialogcontrol: function (node) {
			var nn = g.__noname;
			if (!nn || !nn.ui || !nn.ui.click || !node) return;
			resetClickFlags(nn);
			if (typeof nn.ui.click.dialogcontrol === 'function') nn.ui.click.dialogcontrol.call(node);
			resetClickFlags(nn);
		},
		ok: function (node) {
			return dispatchConfirmBtn(g.__noname, node, 'ok');
		},
		cancel: function (node) {
			return dispatchConfirmBtn(g.__noname, node, 'cancel');
		}
	};

	// --- Config Persistence (Immediate atomic write + dedicated saves/vita_prefs.json immune to IDB races) ---
	var _cfgCache = null;
	var _vitaPrefsCache = null;
	var VITA_PREF_KEYS = {
		vita_bg: 1, vita_mascot: 1, vita_vfx: 1, vita_skins: 1, vita_auto_dyn_skin: 1,
		vita_bgm_on: 1, vita_bgm_vol: 1, vita_sfx_on: 1, vita_sfx_vol: 1,
		theme: 1, hp_style: 1, cardback_style: 1,
		background_music: 1, sort: 1, game_speed: 1,
		mode: 1, characters: 1, cards: 1, last_ip: 1
	};
	function isVitaPrefKey(k) {
		return !!(VITA_PREF_KEYS[k] || k.indexOf('_mode_config_') > 0);
	}
	function readVitaPrefs() {
		if (_vitaPrefsCache) return _vitaPrefsCache;
		try {
			var raw = __nn.vfs_read_text('saves/vita_prefs.json');
			var p = raw ? JSON.parse(raw) : null;
			_vitaPrefsCache = (p && typeof p === 'object') ? p : {};
		} catch (e) { _vitaPrefsCache = {}; }
		return _vitaPrefsCache;
	}
	var _vitaPrefsDirty = false;
	var _lastVitaPrefsJson = '';
	function writeVitaPrefsNow(prefs, syncNow) {
		_vitaPrefsCache = prefs;
		_vitaPrefsDirty = false;
		try {
			var json = JSON.stringify(prefs);
			if (!syncNow && json === _lastVitaPrefsJson) return;
			_lastVitaPrefsJson = json;
			if (!syncNow && typeof __nn.vfs_write_text_async === 'function') __nn.vfs_write_text_async('saves/vita_prefs.json', json);
			else if (typeof __nn.vfs_write_text === 'function') __nn.vfs_write_text('saves/vita_prefs.json', json);
			else __nn.vfs_write_bytes('saves/vita_prefs.json', new TextEncoder().encode(json));
		} catch (e) {}
	}
	g.__nnMergeVitaPrefsIntoConfig = function (map) {
		if (!map || typeof map !== 'object') return;
		var vp = readVitaPrefs();
		for (var k in vp) {
			if (Object.prototype.hasOwnProperty.call(vp, k) && vp[k] !== undefined) map[k] = vp[k];
		}
		map.show_splash = 'off';
		map.new_tutorial = true;
		map.character_dialog_tool = 'all';
		map.showMax_character_number = '0';
	};
	var _cfgLoaded = false;
	var _cfgFlushTimer = 0;
	function readCfg() {
		if (_cfgLoaded && _cfgCache) return _cfgCache;
		var base = {};
		try {
			var raw = __nn.vfs_read_text('saves/idb_config.json');
			var parsed = raw ? JSON.parse(raw) : null;
			if (parsed && typeof parsed === 'object') base = parsed;
		} catch (e) {}
		var vp = readVitaPrefs();
		for (var k in vp) {
			if (Object.prototype.hasOwnProperty.call(vp, k) && vp[k] !== undefined) base[k] = vp[k];
		}
		_cfgCache = base;
		_cfgLoaded = true;
		return _cfgCache;
	}
	var _cfgDirty = false;
	var _lastCfgJson = '';
	g.__nnInvalidateCfgCache = function () {
		_cfgCache = null;
		_cfgLoaded = false;
		_cfgDirty = false;
		_lastCfgJson = '';
		_lastVitaPrefsJson = '';
		if (_cfgFlushTimer) { clearTimeout(_cfgFlushTimer); _cfgFlushTimer = 0; }
	};
	function flushCfgNow(syncNow) {
		if (_cfgFlushTimer) { clearTimeout(_cfgFlushTimer); _cfgFlushTimer = 0; }
		if (_vitaPrefsDirty && _vitaPrefsCache) writeVitaPrefsNow(_vitaPrefsCache, syncNow);
		if (!_cfgDirty || !_cfgCache) return;
		_cfgDirty = false;
		try {
			var json = JSON.stringify(_cfgCache);
			if (!syncNow && json === _lastCfgJson) return;
			_lastCfgJson = json;
			if (!syncNow && typeof __nn.vfs_write_text_async === 'function') __nn.vfs_write_text_async('saves/idb_config.json', json);
			else if (typeof __nn.vfs_write_text === 'function') __nn.vfs_write_text('saves/idb_config.json', json);
			else __nn.vfs_write_bytes('saves/idb_config.json', new TextEncoder().encode(json));
			if (typeof g.__nnClearIdbCache === 'function') g.__nnClearIdbCache('config');
		} catch (e) {}
	}
	/* Hook into global __nnFlushAllIdb: flush upstream IDB stores (data/video) FIRST, then commit Vita UI config patch! */
	var _prevFlushAllIdb = g.__nnFlushAllIdb;
	g.__nnFlushAllIdb = function () {
		if (typeof _prevFlushAllIdb === 'function') _prevFlushAllIdb();
		flushCfgNow(true);
	};
	function writeCfg(patch, immediate) {
		var c = readCfg();
		var vp = readVitaPrefs();
		var vpDirty = false;
		for (var k in patch) {
			c[k] = patch[k];
			if (isVitaPrefKey(k)) {
				vp[k] = patch[k];
				vpDirty = true;
			}
		}
		/* Never allow upstream Vue #splash or HTML tutorial to stall Vita boot */
		c.show_splash = 'off';
		c.new_tutorial = true;
		_cfgCache = c;
		_cfgLoaded = true;
		_cfgDirty = true;
		if (vpDirty) {
			_vitaPrefsCache = vp;
			_vitaPrefsDirty = true;
		}
		if (immediate) {
			flushCfgNow(true);
		} else if (!_cfgFlushTimer) {
			_cfgFlushTimer = setTimeout(function () { flushCfgNow(false); }, 400);
		}
		return c;
	}

	// --- Master Tables (100% Upstream 11 Playable Stock Modes, 26 Char Packs, 10 Card Packs, 8 Extensions, 27 BGs, 14 BGMs) ---
	var ALL_MODES = [
		{ id: 'identity', name: '身份',   full: '身份模式', desc: '2–8人经典主忠反内博弈 · 标准 / 明忠 / 谋攻' },
		{ id: 'guozhan',  name: '国战',   full: '国战模式', desc: '2–8人魏蜀吴群双将暗置，支持势备 / 应变 / 九变 / 怀旧 / 自由' },
		{ id: 'versus',   name: '对决',   full: '对决模式', desc: '2v2欢乐 · 4v4对抗 · 3v3统率 · 4v4官渡 · 4v4剑阁 · 2v2v2v2四国 · 自由' },
		{ id: 'connect',  name: '联机',   full: '联机大厅', desc: '局域网 / WebSocket 联机对战（1v1 / 2v2 / 3v3 / 4v4 / 身份）' },
		{ id: 'boss',     name: '挑战',   full: '挑战模式', desc: '1v3 多人合作迎战虎牢关吕布、年兽、魔神等强敌' },
		{ id: 'doudizhu', name: '斗地主', full: '斗地主',   desc: '1v2 休闲 / 开黑 / 欢乐 / 兵临 / 智斗，地主独战两农民' },
		{ id: 'single',   name: '单挑',   full: '单挑模式', desc: '1v1 新1v1 / 点将单挑 / 血战长坂坡 / 无限火力' },
		{ id: 'chess',    name: '战棋',   full: '战棋模式', desc: '格子棋盘走位对战：自由战棋 / 3v3 统率战棋 / 君主模式' },
		{ id: 'tafang',   name: '塔防',   full: '塔防模式', desc: '简单 / 普通 / 困难 策略布阵防守波次进攻' },
		{ id: 'stone',    name: '炉石',   full: '炉石模式', desc: '1v1–8v8 水晶法力曲线、随从交锋与英雄技能卡战' },
		{ id: 'brawl',    name: '乱斗',   full: '乱斗模式', desc: '百变规则趣味乱斗与 12 个官方自定义挑战场景' }
	];

	var ALL_CHAR_PACKS = [
		{ id: 'standard',  name: '标准',   desc: '三国杀最经典的 33 位基础标准武将，规则简洁易上手。' },
		{ id: 'shenhua',   name: '神话',   desc: '风、火、林、山、阴、雷六大经典扩展武将。' },
		{ id: 'refresh',   name: '界限',   desc: '界限突破重制增强版经典武将（界刘备、界曹操等）。' },
		{ id: 'yijiang',   name: '一将',   desc: '一将成名 2011–2017 原创人气武将全集。' },
		{ id: 'extra',     name: '神将',   desc: '神关羽、神吕布、神曹操、神诸葛亮等全套神将。' },
		{ id: 'sp',        name: 'SP',     desc: 'SP 特别篇与星火燎原等海量特色武将。' },
		{ id: 'mobile',    name: '移动版', desc: '三国杀移动版（手杀）专属强势武将合集。' },
		{ id: 'onlyOL',    name: 'OL专属', desc: '三国杀 Online 官方独占界限与限定武将。' },
		{ id: 'tw',        name: '海外',   desc: '海外服与十周年联动原创特色武将。' },
		{ id: 'sb',        name: '谋攻篇', desc: '谋黄忠、谋徐盛、谋曹操等谋攻篇高强度武将。' },
		{ id: 'clan',      name: '门阀',   desc: '门阀士族家族技联动特色扩展包。' },
		{ id: 'huicui',    name: '群英',   desc: '群英荟萃与限时活动精选武将合集。' },
		{ id: 'shiji',     name: '始计篇', desc: '智、信、仁、勇、严始计篇经典武将。' },
		{ id: 'xianding',  name: '限定',   desc: '限定珍藏与节日纪念专属武将。' },
		{ id: 'sp2',       name: '系列',   desc: 'SP2 系列扩展与特色主题武将。' },
		{ id: 'jsrg',      name: '江山',   desc: '江山如故剧情线特色历史名将。' },
		{ id: 'newjiang',  name: '新将',   desc: '新一代一将成名原创人气扩展武将。' },
		{ id: 'bingshi',   name: '兵势',   desc: '兵势篇战术连携与阵型特色武将。' },
		{ id: 'sxrm',      name: '山河',   desc: '山河图与蚀心入魔剧情专属扩展武将。' },
		{ id: 'collab',    name: '联动',   desc: '跨界联动与纪念彩蛋角色。' },
		{ id: 'old',       name: '怀旧',   desc: '历史旧版技能保留武将包。' },
		{ id: 'offline',   name: '线下',   desc: '线下实体面杀专属武将合集（已静态展开 ESM）。' },
		{ id: 'yingbian',  name: '应变',   desc: '应变篇晋势力与特殊应变机制武将。' },
		{ id: 'diy',       name: 'DIY',    desc: '官方内置趣味 DIY 创意武将。' },
		{ id: 'sixiang',   name: '四象',   desc: '四象封印特色机制武将。' },
		{ id: 'key',       name: 'Key',    desc: 'Key 社二次元跨界趣味联动角色。' }
	];

	var ALL_CARD_PACKS = [
		{ id: 'standard', name: '标准牌堆', desc: '杀、闪、桃、无中生有、过河拆桥等基础牌堆。' },
		{ id: 'extra',    name: '军争篇',   desc: '酒、火杀、雷杀、铁索连环、火攻、藤甲、白银狮子。' },
		{ id: 'sp',       name: 'SP 卡牌',  desc: '木牛流马、银月枪、水淹七军等 SP 扩展卡牌。' },
		{ id: 'guozhan',  name: '国战卡牌', desc: '以逸待劳、远交近攻、知己知彼、三尖两刃刀等。' },
		{ id: 'yingbian', name: '应变篇',   desc: '冰杀、洞烛先机、出其不意、天机图等应变牌。' },
		{ id: 'yongjian', name: '用间篇',   desc: '刺杀、毒、赠予机制用间篇专属卡牌。' },
		{ id: 'zhulu',    name: '逐鹿天下', desc: '逐鹿天下特殊兵械与锦囊扩展牌堆。' },
		{ id: 'huodong',  name: '活动卡牌', desc: '官方节日活动与限时模式专属卡牌。' },
		{ id: 'jiubian',  name: '九变篇',   desc: '国战九变篇进阶战术与特殊卡牌。' },
		{ id: 'xianxia',  name: '仙侠卡牌', desc: '仙侠联动法宝与特殊效果扩展卡牌。' }
	];

	var ALL_EXTENSIONS = [
		{ id: '_dyn_dlc', name: '★ 动皮资源包', desc: '已内置 Spine 动态皮肤包（71款武将60FPS实时动皮 + 15只灵宠桌宠，支持外置覆盖）' },
		{ id: 'boss',     name: '挑战Boss扩展', desc: '增强 Boss 战模式与专属强敌技能库' },
		{ id: 'cardpile', name: '牌堆补充包',   desc: '提供额外趣味牌堆微调规则' },
		{ id: 'coin',     name: '金币系统',     desc: '启用对局金币奖励与换将消耗记录' },
		{ id: 'wuxing',   name: '五行生克',     desc: '为武将赋予金木水火土五行相克玩法' },
		{ id: 'jlsg',     name: '极略三国',     desc: '内置经典极略三国衍生规则扩展' },
		{ id: 'decadeUI', name: '十周年UI样式', desc: '本移植版已由原生 GPU 图集直接 1:1 硬件驱动' },
		{ id: 'shousha',  name: '手杀左手布局', desc: '原汁原味 960×544 手杀左手与 Spine 特效渲染' },
		{ id: 'music',    name: '背景音乐扩展', desc: '内置全 15 首立体声 MP3 官方原声 BGM' }
	];

	// 21 Authentic Scenic / Three-Kingdoms Table Wallpapers (100% verified inside ui_art.pak, ZERO character names!)
	var BG_PRESETS = [
		{ file: 'ol_bg.jpg',                name: '龙纹' },
		{ file: 'xinsha_bg.jpg',            name: '新杀' },
		{ file: 'zhulin_bg.jpg',            name: '竹林' },
		{ file: 'zhanhuo_bg.jpg',           name: '战火' },
		{ file: 'taoyuan_bg.jpg',           name: '桃园' },
		{ file: 'lanting_bg.jpg',           name: '兰亭' },
		{ file: 'huangtian_bg.jpg',         name: '黄天' },
		{ file: 'shengshi_bg.jpg',          name: '盛世' },
		{ file: 'zhanyun_bg.jpg',           name: '战云' },
		{ file: 'sanying_bg.jpg',           name: '三英' },
		{ file: 'xiongxin_bg.jpg',          name: '雄心' },
		{ file: 'yinxiang_bg.jpg',          name: '印象' },
		{ file: 'wangshi_bg.jpg',           name: '往事' },
		{ file: 'beipan_bg.jpg',            name: '背叛' },
		{ file: 'noname_bg.jpg',            name: '璀璨' },
		{ file: 'wuming_bg.jpg',            name: '无名' },
		{ file: 'september_bg.jpg',         name: '九月' },
		{ file: 'oltianhou_spade_bg.jpg',   name: '黑桃' },
		{ file: 'oltianhou_heart_bg.jpg',   name: '红桃' },
		{ file: 'oltianhou_club_bg.jpg',    name: '梅花' },
		{ file: 'oltianhou_diamond_bg.jpg', name: '方片' }
	];

	var BGM_PRESETS = [
		{ file: 'music_default.mp3',   name: '貂蝉经典(默认)' },
		{ file: 'music_diaochan.mp3',  name: '闭月羞花' },
		{ file: 'music_shezhan.mp3',   name: '舌战群儒' },
		{ file: 'music_danji.mp3',     name: '单骑救主' },
		{ file: 'music_jifeng.mp3',    name: '疾风劲草' },
		{ file: 'music_jilve.mp3',     name: '极略天下' },
		{ file: 'music_phliosophy.mp3',name: '谋定天下' },
		{ file: 'music_xiaying.mp3',   name: '侠影清风' },
		{ file: 'aozhan_shousha.mp3',  name: '鏖战·手杀' },
		{ file: 'aozhan_online.mp3',   name: '鏖战·OL' },
		{ file: 'aozhan_chaoming.mp3', name: '鏖战·朝明' },
		{ file: 'aozhan_rewrite.mp3',  name: '鏖战·重制' },
		{ file: 'effect_caomaoBJM.mp3',name: '曹髦决进' },
		{ file: 'effect_tuishouBGM.mp3',name: '推手雅韵' },
		{ file: 'effect_yinzhanBGM.mp3',name: '隐战惊雷' },
		{ file: 'off',                 name: '静音关闭' }
	];

	var MASCOT_PRESETS = [
		{ id: 'zhenji',   name: '甄姬-才颜双绝', path: 'assets/vfx/bg_zhenji.png',   cols: 12, frames: 108, dur: 5333, x: 706, y: 294, w: 192, h: 250 },
		{ id: 'diaochan', name: '貂蝉-玉婵仙子', path: 'assets/vfx/bg_diaochan.png', cols: 12, frames: 96,  dur: 4333, x: 706, y: 294, w: 192, h: 250 },
		{ id: 'xiaosha',  name: '小杀',          path: 'assets/vfx/bg_xiaosha.png',  cols: 8,  frames: 40,  dur: 1667, x: 726, y: 350, w: 160, h: 192 },
		{ id: 'off',      name: '关闭动态背景',  path: '', cols: 1, frames: 1, dur: 1000, x: 0, y: 0, w: 0, h: 0 }
	];

	var VFX_LEVEL_NAMES = ['关闭', '精简特效', '完整特效'];
	var SORT_PRESETS = [
		{ id: 'type_sort',   name: '按类型', short: '类' },
		{ id: 'suit_sort',   name: '按花色', short: '色' },
		{ id: 'number_sort', name: '按点数', short: '点' }
	];
	var THEME_LIST = [
		{ id: 'simple',  name: '简约 (默认)' },
		{ id: 'music',   name: '音乐 (深灰)' },
		{ id: 'woodden', name: '木纹 (典雅)' }
	];
	var HP_STYLES = [
		{ id: 'glass',    name: '琉璃勾玉' },
		{ id: 'official', name: '官方勾玉' },
		{ id: 'xinglass', name: '新琉璃' },
		{ id: 'round',    name: '圆形珠玉' },
		{ id: 'xinround', name: '新圆玉' },
		{ id: 'ol',       name: 'OL勾玉' },
		{ id: 'emotion',  name: '表情勾玉' }
	];
	var CARDBACK_STYLES = [
		{ id: 'liusha',   name: '流沙金纹' },
		{ id: 'official', name: '官方三国杀' },
		{ id: 'feicheng', name: '飞城雅韵' },
		{ id: 'ol',       name: 'OL典藏' },
		{ id: 'new',      name: '新版卡背' }
	];

	var SEAT_CN = ['一', '二', '三', '四', '五', '六', '七', '八'];

	// Full 63 Native-HD 2x2 SSAA battle VFX spritesheet table (56 upstream Ten-Year Spine + 7 studio-grade HD remakes/additions, all <= 2048x2048!)
	var VFX_SPECS = {
		nanman:       { path: 'assets/vfx/fx_nanman.png',       cols: 5, frames: 20, cw: 384, ch: 360, w: 384, h: 360, dur: 1650, ox:   0.0, oy:   0.0, ybot: 301.0, global: true },
		wanjian:      { path: 'assets/vfx/fx_wanjian.png',      cols: 4, frames: 20, cw: 512, ch: 288, w: 640, h: 360, dur: 1280, ox:   0.0, oy:   0.0, ybot: 223.5, global: true },
		jisha:        { path: 'assets/vfx/fx_jisha.png',        cols: 4, frames: 20, cw: 512, ch: 288, w: 512, h: 288, dur: 1800, ox:   0.0, oy:   0.0, ybot: 190.0, global: true },
		xianding:     { path: 'assets/vfx/fx_xianding.png',     cols: 4, frames: 20, cw: 512, ch: 288, w: 480, h: 270, dur: 1320, ox:   0.0, oy:   0.0, ybot: 229.5, global: true },
		zhanhuo:      { path: 'assets/vfx/fx_zhanhuo.png',      cols: 4, frames: 24, cw: 512, ch: 288, w: 560, h: 315, dur: 2800, ox:   0.0, oy:   0.0, ybot: 241.5, global: true },
		taoyuan:      { path: 'assets/vfx/fx_taoyuan.png',      cols: 5, frames: 20, cw: 288, ch: 288, w: 260, h: 260, dur: 1450, ox:   0.0, oy:   0.0, ybot: 211.0, global: true },
		wugu:         { path: 'assets/vfx/fx_wugu.png',         cols: 5, frames: 20, cw: 240, ch: 240, w: 200, h: 200, dur: 1400, ox:   0.0, oy:   0.0, ybot: 210.0, global: true },
		pindian:      { path: 'assets/vfx/fx_pindian.png',      cols: 5, frames: 20, cw: 224, ch: 224, w: 260, h: 260, dur: 1250, ox:   0.0, oy:   0.0, ybot: 148.0, global: true },
		shandian:     { path: 'assets/vfx/fx_shandian.png',     cols: 5, frames: 20, cw: 240, ch: 240, w: 184, h: 204, dur: 950,  ox:   0.7, oy:   8.2, ybot: 201.0 },
		huogong:      { path: 'assets/vfx/fx_huogong.png',      cols: 5, frames: 20, cw: 240, ch: 240, w: 184, h: 184, dur: 1350, ox:  -5.6, oy:   3.3, ybot: 187.0 },
		jineng:       { path: 'assets/vfx/fx_jineng.png',       cols: 6, frames: 24, cw: 208, ch: 248, w: 148, h: 176, dur: 880,  ox:   5.3, oy:   2.3, ybot: 200.0 },
		hongsha:      { path: 'assets/vfx/fx_hongsha.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 168, h: 168, dur: 980,  ox:   1.2, oy: -16.7, ybot: 153.0 },
		heisha:       { path: 'assets/vfx/fx_heisha.png',       cols: 5, frames: 20, cw: 208, ch: 208, w: 168, h: 168, dur: 980,  ox:   1.2, oy: -16.8, ybot: 153.0 },
		huosha:       { path: 'assets/vfx/fx_huosha.png',       cols: 5, frames: 20, cw: 208, ch: 208, w: 168, h: 168, dur: 1020, ox:  -7.4, oy: -16.8, ybot: 139.0 },
		leisha:       { path: 'assets/vfx/fx_leisha.png',       cols: 5, frames: 20, cw: 208, ch: 208, w: 168, h: 168, dur: 1020, ox:   6.6, oy: -13.2, ybot: 146.0 },
		bingsha:      { path: 'assets/vfx/fx_bingsha.png',      cols: 5, frames: 20, cw: 224, ch: 224, w: 168, h: 168, dur: 1020, ox:   0.8, oy:   1.4, ybot: 168.0 },
		juedou:       { path: 'assets/vfx/fx_juedou.png',       cols: 5, frames: 20, cw: 224, ch: 224, w: 168, h: 168, dur: 1250, ox:   0.9, oy:  -4.0, ybot: 156.0 },
		jiedao:       { path: 'assets/vfx/fx_jiedao.png',       cols: 5, frames: 20, cw: 224, ch: 224, w: 164, h: 164, dur: 1250, ox:  -0.7, oy:   4.8, ybot: 158.0 },
		shuiyan:      { path: 'assets/vfx/fx_shuiyan.png',      cols: 5, frames: 20, cw: 224, ch: 224, w: 180, h: 180, dur: 1350, ox:  -0.2, oy:   1.9, ybot: 158.0 },
		du:           { path: 'assets/vfx/fx_du.png',           cols: 5, frames: 20, cw: 224, ch: 224, w: 158, h: 158, dur: 1150, ox:  -0.8, oy:  -3.6, ybot: 159.0 },
		shan:         { path: 'assets/vfx/fx_shan.png',         cols: 5, frames: 20, cw: 208, ch: 208, w: 156, h: 156, dur: 1150, ox:  12.4, oy:  -7.4, ybot: 136.0 },
		tao:          { path: 'assets/vfx/fx_tao.png',          cols: 5, frames: 20, cw: 208, ch: 208, w: 156, h: 156, dur: 1150, ox:  -0.4, oy:  46.8, ybot: 188.0 },
		jiu:          { path: 'assets/vfx/fx_jiu.png',          cols: 5, frames: 20, cw: 208, ch: 208, w: 156, h: 156, dur: 860,  ox:  -7.7, oy:  53.3, ybot: 194.0 },
		shouji:       { path: 'assets/vfx/fx_shouji.png',       cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 580,  ox:  -5.3, oy:   7.0, ybot: 184.0 },
		zhiliao:      { path: 'assets/vfx/fx_zhiliao.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1100, ox:  11.7, oy:  14.3, ybot: 170.5 },
		guohe:        { path: 'assets/vfx/fx_guohe.png',        cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1500, ox:   0.8, oy:  -2.1, ybot: 156.0 },
		shunshou:     { path: 'assets/vfx/fx_shunshou.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1250, ox:  30.6, oy:   6.2, ybot: 152.0 },
		wanjian_card: { path: 'assets/vfx/fx_wanjian_card.png', cols: 5, frames: 20, cw: 208, ch: 208, w: 164, h: 164, dur: 1400, ox:  36.8, oy:  39.7, ybot: 178.0 },
		wuxie:        { path: 'assets/vfx/fx_wuxie.png',        cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1350, ox: -13.0, oy:  21.0, ybot: 185.0 },
		wuzhong:      { path: 'assets/vfx/fx_wuzhong.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1350, ox:   2.8, oy:  38.9, ybot: 191.0 },
		tiesuo:       { path: 'assets/vfx/fx_tiesuo.png',       cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1500, ox:  -0.2, oy:  -5.1, ybot: 181.0 },
		lebu:         { path: 'assets/vfx/fx_lebu.png',         cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1500, ox:   0.9, oy:   2.8, ybot: 160.0 },
		bingliang:    { path: 'assets/vfx/fx_bingliang.png',    cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1400, ox:  13.3, oy: -18.5, ybot: 129.0 },
		panding:      { path: 'assets/vfx/fx_panding.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1200, ox:  -2.4, oy:   1.0, ybot: 185.0 },
		zhenwang:     { path: 'assets/vfx/fx_zhenwang.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 950,  ox:  -3.3, oy:  -0.1, ybot: 162.0 },
		caochuan:     { path: 'assets/vfx/fx_caochuan.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1450, ox:   0.1, oy:   1.1, ybot: 178.0 },
		shushang:     { path: 'assets/vfx/fx_shushang.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1450, ox:  -2.0, oy:   7.7, ybot: 187.0 },
		yuanjiao:     { path: 'assets/vfx/fx_yuanjiao.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1450, ox:   0.1, oy:   6.8, ybot: 155.0 },
		zhiji:        { path: 'assets/vfx/fx_zhiji.png',        cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1450, ox:   0.6, oy:   0.0, ybot: 175.0 },
		zhulu:        { path: 'assets/vfx/fx_zhulu.png',        cols: 5, frames: 20, cw: 208, ch: 208, w: 160, h: 160, dur: 1300, ox:   6.3, oy: -14.8, ybot: 127.0 },
		bagua:        { path: 'assets/vfx/fx_baguazhen.png',    cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   0.1, oy:   0.3, ybot: 154.0 },
		renwang:      { path: 'assets/vfx/fx_renwangdun.png',   cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:  -0.5, oy:  -2.5, ybot: 160.0 },
		baiyinshizi:  { path: 'assets/vfx/fx_baiyinshizi.png',  cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   2.0, oy:   1.4, ybot: 159.0 },
		tengjiafy:    { path: 'assets/vfx/fx_tengjiafy.png',    cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:  10.0, oy: -17.1, ybot: 137.0 },
		tengjiars:    { path: 'assets/vfx/fx_tengjiars.png',    cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   6.5, oy:  -4.4, ybot: 149.0 },
		zhuge:        { path: 'assets/vfx/fx_zhugeliannu.png',  cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1400, ox: -12.4, oy:   4.7, ybot: 148.0 },
		fangtian:     { path: 'assets/vfx/fx_fangtian.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox: -21.3, oy:  17.4, ybot: 158.5 },
		qilingong:    { path: 'assets/vfx/fx_qilingong.png',    cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:  29.9, oy:  27.9, ybot: 157.0 },
		qinglong:     { path: 'assets/vfx/fx_qinglong.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1550, ox:  -1.0, oy:   0.5, ybot: 153.0 },
		zhangba:      { path: 'assets/vfx/fx_zhangba.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox: -10.6, oy:  18.2, ybot: 171.0 },
		cixiong:      { path: 'assets/vfx/fx_cixiong.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox: -39.0, oy:  20.5, ybot: 149.5 },
		hanbing:      { path: 'assets/vfx/fx_hanbing.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1550, ox:  -1.4, oy:  36.6, ybot: 175.0 },
		guanshi:      { path: 'assets/vfx/fx_guanshi.png',      cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1500, ox: -21.4, oy:  28.4, ybot: 156.0 },
		qinggang:     { path: 'assets/vfx/fx_qinggang.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   5.9, oy:  -5.7, ybot: 132.0 },
		guding:       { path: 'assets/vfx/fx_guding.png',       cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox: -31.1, oy:   2.9, ybot: 168.0 },
		zhuque:       { path: 'assets/vfx/fx_zhuque.png',       cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   1.5, oy:  11.1, ybot: 173.0 },
		jinhe:        { path: 'assets/vfx/fx_jinhe.png',        cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1350, ox:   3.8, oy:  25.4, ybot: 166.5 },
		numa:         { path: 'assets/vfx/fx_numa.png',         cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   4.2, oy:  16.1, ybot: 179.0 },
		nvzhuang:     { path: 'assets/vfx/fx_nvzhuang.png',     cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   6.7, oy:   3.5, ybot: 164.0 },
		wufengjian:   { path: 'assets/vfx/fx_wufengjian.png',   cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1350, ox:  20.6, oy: -24.9, ybot: 122.5 },
		yajiaoqiang:  { path: 'assets/vfx/fx_yajiaoqiang.png',  cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1450, ox:   0.6, oy:   2.7, ybot: 165.0 },
		yinfengjia:   { path: 'assets/vfx/fx_yinfengjia.png',   cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1400, ox:  -5.3, oy:  -1.0, ybot: 163.0 },
		zheji:        { path: 'assets/vfx/fx_zheji.png',        cols: 5, frames: 20, cw: 208, ch: 208, w: 154, h: 154, dur: 1350, ox:  28.4, oy:   0.2, ybot: 131.0 }
	};
	var EQUIP_SKILL_VFX = {
		bagua_skill: 'bagua', bazhen_bagua: 'bagua', linglong_bagua: 'bagua',
		renwang_skill: 'renwang',
		baiyin_skill: 'baiyinshizi', baiyin: 'baiyinshizi',
		tengjia1: 'tengjiafy', tengjia2: 'tengjiafy', tengjia3: 'tengjiars',
		zhuge_skill: 'zhuge',
		fangtian_skill: 'fangtian', fangtian: 'fangtian',
		qilin_skill: 'qilingong', qilin: 'qilingong',
		qinglong_skill: 'qinglong', qinglong: 'qinglong',
		zhangba_skill: 'zhangba', zhangba: 'zhangba',
		cixiong_skill: 'cixiong', cixiong: 'cixiong',
		hanbing_skill: 'hanbing', hanbing: 'hanbing',
		guanshi_skill: 'guanshi', guanshi: 'guanshi',
		qinggang_skill: 'qinggang', qinggang: 'qinggang',
		guding_skill: 'guding', guding: 'guding',
		zhuque_skill: 'zhuque', zhuque: 'zhuque',
		jinhe_skill: 'jinhe', numa_skill: 'numa', nvzhuang_skill: 'nvzhuang',
		wufengjian_skill: 'wufengjian', yajiaoqiang_skill: 'yajiaoqiang',
		yinfengjia_skill: 'yinfengjia', zheji_skill: 'zheji'
	};
	function playEffectSfx(name, vol) {
		if (!name || typeof __nn.audio_play !== 'function') return;
		var sGain = (typeof g.__nnSfxGain === 'number') ? g.__nnSfxGain : 1.0;
		if (sGain <= 0) return;
		var path = 'audio/effect/' + name + '.mp3';
		var finalVol = Math.max(1, Math.min(255, Math.round((vol || 195) * sGain)));
		if (__nn.vfs_exists(path)) __nn.audio_play(path, 0, finalVol);
	}

	// --- GPU Sprite Atlas & Texture Caches ---
	var _atlasCache = Object.create(null);
	function AT(name) {
		if (name in _atlasCache) return _atlasCache[name];
		var id = (__nn.atlas_get) ? __nn.atlas_get('ui/' + name + '.png') : -1;
		_atlasCache[name] = id;
		return id;
	}

	var _vfsTexCache = Object.create(null);
	var _dualCropCache = Object.create(null);
	var _wideCropCache = Object.create(null);
	var _charPortCache = Object.create(null);
	var _cardArtCache = Object.create(null);
	var _mascotUvCache = Object.create(null);
	var _dynSkinUvCache = Object.create(null);
	var _dynEntryByTexId = Object.create(null);
	var _dynImgBindings = [];
	var _dynTickStamp = 0;
	var _nodeVisById = Object.create(null);
	var _nodeParentById = Object.create(null);
	var _skinVersion = 0;
	var _lastTexEvictions = 0;
	var _curFrameId = 0;
	var _texEpochFrame = -1;
	var _needResyncImages = false;
	function syncTexCacheEpoch() {
		if (_texEpochFrame === _curFrameId) return;
		_texEpochFrame = _curFrameId;
		if (!__nn.tex_evictions) return;
		var ev = __nn.tex_evictions() >>> 0;
		if (ev !== _lastTexEvictions) {
			_lastTexEvictions = ev;
			_vfsTexCache = Object.create(null);
			_dualCropCache = Object.create(null);
			_wideCropCache = Object.create(null);
			_charPortCache = Object.create(null);
			_cardArtCache = Object.create(null);
			_mascotUvCache = Object.create(null);
			_dynSkinUvCache = Object.create(null);
			_dynEntryByTexId = Object.create(null);
			for (var di0 = 0; di0 < _dynImgBindings.length; di0++) _dynImgBindings[di0]._dynEntry = null;
			_dynImgBindings.length = 0;
			_hpTexResCache = Object.create(null);
			_cbTexResCache = Object.create(null);
			_zhFbFrames = null;
			_skinVersion++;
			mascotCurId = '';
			mascotPrefetchedId = '';
			_needResyncImages = true;
		}
	}
	function loadVfsTex(path, radius) {
		if (_texEpochFrame !== _curFrameId) syncTexCacheEpoch();
		var key = (radius || 0) + ':' + path;
		if (key in _vfsTexCache) return _vfsTexCache[key];
		var id = -1;
		try {
			/* Call __nn.tex_load directly (it already checks VFS/GXT in O(1) and returns -1 on miss — saves 1 C FFI crossing!) */
			id = __nn.tex_load(path, 1, radius || 0);
		} catch (e) {
			id = -1;
		}
		_vfsTexCache[key] = id;
		return id;
	}
	/* Non-blocking Core 1 async loader:
	 *   >= 0 : LRU / ready hit (cached in _vfsTexCache)
	 *   -1   : missing in VFS (cached in _vfsTexCache)
	 *   -2   : exists & queued onto Core 1 async decoder (NOT cached; auto-refreshes via __nn.tex_ready_count()!) */
	function loadVfsTexAsync(path, radius) {
		if (_texEpochFrame !== _curFrameId) syncTexCacheEpoch();
		var key = (radius || 0) + ':' + path;
		if (key in _vfsTexCache) return _vfsTexCache[key];
		if (typeof __nn.tex_try_load !== 'function') return loadVfsTex(path, radius);
		var id = -1;
		try {
			id = __nn.tex_try_load(path, 1, radius || 0);
		} catch (e) {
			id = -1;
		}
		if (id !== -2) _vfsTexCache[key] = id;
		return id;
	}

	var _gzFallbackTr = null;
	var _allFallbackTr = null;
	try {
		var allTrRaw = __nn.vfs_read_text('assets/all_translate.json');
		if (allTrRaw) _allFallbackTr = JSON.parse(allTrRaw);
	} catch (e) {}
	try {
		var gzRaw = __nn.vfs_read_text('assets/gz_translate.json');
		if (gzRaw) _gzFallbackTr = JSON.parse(gzRaw);
	} catch (e) {}
	var _TR_TAG_PREFIXES = [
		['re_', '界'], ['shen_', '神'], ['sp_', 'SP'], ['ol_', 'OL'], ['sb_', '谋'],
		['std_', '标'], ['old_', '旧'], ['tw_', 'TW'], ['dc_', 'DC'], ['xin_', '新'],
		['jin_', '晋'], ['mb_', '手杀'], ['jsrg_', '江山'], ['pot_', '势'], ['clan_', '族']
	];
	var _TR_STRIP_RE = /^(?:gz_|kof_|single_|vs_|versus_|chess_|stone_|tafang_|brawl_|boss_|new_|jun_|std_|old_|re_|sp_|ol_|sb_|tw_|dc_|xin_|jin_|mb_|jsrg_|pot_|clan_|ws_|pk_|yj_)/;
	function resolveFallbackChineseName(id, lib) {
		if (!id || typeof id !== 'string') return '';
		if (lib && lib.translate && lib.translate[id]) return lib.translate[id];
		if (_allFallbackTr && _allFallbackTr[id]) return _allFallbackTr[id];
		if (_gzFallbackTr && _gzFallbackTr[id]) return _gzFallbackTr[id];
		var raw = id;
		if (raw.indexOf('::') >= 0) raw = raw.split('::')[1] || raw;
		if (_allFallbackTr && _allFallbackTr[raw]) return _allFallbackTr[raw];
		var bare = raw.replace(/^(?:gz_|kof_|single_|vs_|versus_|chess_|stone_|tafang_|brawl_|boss_)/, '');
		if (bare !== raw) {
			if (lib && lib.translate && lib.translate[bare]) return lib.translate[bare];
			if (_allFallbackTr && _allFallbackTr[bare]) return _allFallbackTr[bare];
			if (_gzFallbackTr && _gzFallbackTr[bare]) return _gzFallbackTr[bare];
		}
		for (var ti = 0; ti < _TR_TAG_PREFIXES.length; ti++) {
			var pfx = _TR_TAG_PREFIXES[ti][0];
			if (bare.indexOf(pfx) === 0) {
				var rest = bare.slice(pfx.length);
				var baseNm = (lib && lib.translate && lib.translate[rest]) || (_allFallbackTr && _allFallbackTr[rest]) || '';
				if (baseNm) {
					var tag = _TR_TAG_PREFIXES[ti][1];
					return baseNm.indexOf(tag) === 0 ? baseNm : (tag + baseNm);
				}
			}
		}
		var walk = bare;
		for (var st = 0; st < 4; st++) {
			var nw = walk.replace(_TR_STRIP_RE, '');
			if (!nw || nw === walk) break;
			if (lib && lib.translate && lib.translate[nw]) return lib.translate[nw];
			if (_allFallbackTr && _allFallbackTr[nw]) return _allFallbackTr[nw];
			walk = nw;
		}
		return '';
	}
	var _trBackfilledCount = 0;
	var _trLastCheckMs = -10000;
	function ensureFallbackTranslations(nn, nowMs) {
		if (!nn || !nn.lib || !nn.get) return;
		var lib = nn.lib, get = nn.get;
		if (typeof get.translation === 'function' && !get._nnTrPatched) {
			var origTr = get.translation;
			var _ASCII_TR_RE = /^[a-zA-Z0-9_:\-]+$/;
			get.translation = function (str, arg, arg2) {
				var res = origTr.call(this, str, arg, arg2);
				if (typeof str === 'string' && res === str && _ASCII_TR_RE.test(str)) {
					var fb = resolveFallbackChineseName(str, lib);
					if (fb) return fb;
				}
				return res;
			};
			get._nnTrPatched = true;
		}
		if (lib.translate && (_allFallbackTr || _gzFallbackTr)) {
			/* Avoid calling Object.keys(lib.character) 60 times/sec (~186k string allocs/sec -> GC spikes!).
			 * Run once on boot as soon as packs populate, then re-check at most every 4000ms. */
			var tNow = typeof nowMs === 'number' ? nowMs : 0;
			if (_trBackfilledCount > 0 && (tNow - _trLastCheckMs) < 4000) return;
			_trLastCheckMs = tNow;
			var curCharN = 0, curCardN = 0;
			if (lib.character) { for (var _ck0 in lib.character) curCharN++; }
			if (lib.card) { for (var _dk0 in lib.card) curCardN++; }
			var sig = curCharN * 10000 + curCardN;
			if (sig > 0 && sig !== _trBackfilledCount) {
				_trBackfilledCount = sig;
				if (lib.character) {
					for (var ck in lib.character) {
						if (!lib.translate[ck]) {
							var cnm = resolveFallbackChineseName(ck, lib);
							if (cnm) lib.translate[ck] = cnm;
						}
					}
				}
				if (lib.card) {
					for (var dk in lib.card) {
						if (!lib.translate[dk]) {
							var dnm = resolveFallbackChineseName(dk, lib);
							if (dnm) lib.translate[dk] = dnm;
						}
					}
				}
			}
		}
	}

	// Built-in 1,722 HD Static Skins (`assets/skin_manifest.json`) + Optional External Dynamic Skins DLC (`dlc_dynamic_skins.pak`)
	var _skinManifest = Object.create(null);
	try {
		if (__nn.vfs_exists('assets/skin_manifest.json')) {
			var smRaw = __nn.vfs_read_text('assets/skin_manifest.json');
			if (smRaw) _skinManifest = JSON.parse(smRaw);
		}
	} catch (e) {}
	var _dynManifest = null;
	var _hasDynamicDlc = false;
	var _dynHeroIds = [];
	var _dynUniqueSkinCount = 0;
	var _dynServantCount = 0;
	var _servantsInjected = false;
	var _DYN_FEATURED_ORDER = [
		'daqiao', 'xiaoqiao', 'diaochan', 'zhugeliang', 'zhenji', 'sunshangxiang', 'huangyueying', 'luxun',
		'lvmeng', 're_machao', 'caoying', 'baosanniang', 'wangyi', 'zhangchunhua', 'caojie', 'guozhao',
		'huaman', 'sp_caiwenji', 'dongbai', 'wangyuanji', 'panshu', 'sunhanhua', 'zhugeguo', 'fuhuanghou',
		'hetaihou', 'zhangqiying', 'zhangxingcai', 'mayunlu', 'lukang', 'zhoufei', 'zhouyi', 'daxiaoqiao',
		'sunluban', 'sunluyu', 'xinxianying', 'xiahoushi', 'wuxian', 'yangwan', 'xushi', 'zhangchangpu',
		'fanyufeng', 'luyusheng', 'wangrong', 'zhaoxiang'
	];
	function loadDynamicManifest() {
		try {
			if (!__nn.vfs_exists('assets/dynamic_manifest.json')) return false;
			var dmRaw = __nn.vfs_read_text('assets/dynamic_manifest.json');
			if (!dmRaw) return false;
			_dynManifest = JSON.parse(dmRaw);
			if (_dynManifest && _dynManifest.heroes) {
				_hasDynamicDlc = true;
				var allKeys = Object.keys(_dynManifest.heroes);
				var seenH = Object.create(null);
				var ordered = [];
				for (var fi = 0; fi < _DYN_FEATURED_ORDER.length; fi++) {
					var fk = _DYN_FEATURED_ORDER[fi];
					if (_dynManifest.heroes[fk] && !seenH[fk]) { seenH[fk] = 1; ordered.push(fk); }
				}
				allKeys.sort();
				for (var ki = 0; ki < allKeys.length; ki++) {
					if (!seenH[allKeys[ki]]) { seenH[allKeys[ki]] = 1; ordered.push(allKeys[ki]); }
				}
				_dynHeroIds = ordered;
				var uniqSk = Object.create(null);
				var uniqN = 0;
				for (var ui = 0; ui < allKeys.length; ui++) {
					var arr = _dynManifest.heroes[allKeys[ui]];
					if (!Array.isArray(arr)) continue;
					for (var aj = 0; aj < arr.length; aj++) {
						var sid = arr[aj] && arr[aj].id;
						if (sid && !uniqSk[sid]) { uniqSk[sid] = 1; uniqN++; }
					}
				}
				_dynUniqueSkinCount = uniqN;
			}
			if (_dynManifest && Array.isArray(_dynManifest.servants) && _dynManifest.servants.length > 0) {
				_dynServantCount = _dynManifest.servants.length;
				if (!_servantsInjected) {
					_servantsInjected = true;
					var offPreset = MASCOT_PRESETS.pop();
					for (var dsi = 0; dsi < _dynManifest.servants.length; dsi++) {
						MASCOT_PRESETS.push(_dynManifest.servants[dsi]);
					}
					if (offPreset) MASCOT_PRESETS.push(offPreset);
				}
			}
			return _hasDynamicDlc;
		} catch (e) {
			return false;
		}
	}
	loadDynamicManifest();
	var activeSkins = {};
	var autoDynSkin = true;
	try {
		var _bootSkinCfg = readCfg();
		if (_bootSkinCfg && _bootSkinCfg.vita_skins && typeof _bootSkinCfg.vita_skins === 'object') {
			activeSkins = Object.assign({}, _bootSkinCfg.vita_skins);
		}
		if (_bootSkinCfg && _bootSkinCfg.vita_auto_dyn_skin !== undefined) {
			autoDynSkin = !!_bootSkinCfg.vita_auto_dyn_skin;
		}
	} catch (e) {}
	var _SKIN_PREFIX_RE = /^(?:gz_|new_|jun_|jin_|re_|old_|sp_|sb_|xin_|tw_|dc_|ol_|ws_|mb_|pk_|yj_|jsrg_|clan_|pot_|star_|std_|drag_|x_|v_|yao_|hm_|ps_|pe_|ns_|ty_|yl_|yue_|two_|one_|hr_|xj_|qq_|cx_|wn_|zh_|diy_|shinin_|awaken_|dm_|jd_|ym_|db_|key_|vtb_|boss_|chess_|stone_|tafang_|versus_)/;
	function getSkinCandidates(charId) {
		var rawId = String(charId || '');
		var out = [];
		var seen = Object.create(null);
		function pushC(id) { if (id && !seen[id]) { seen[id] = 1; out.push(id); } }
		if (rawId.indexOf('::') >= 0) pushC(rawId.split('::')[1]);
		pushC(rawId);
		var w = rawId;
		for (var s = 0; s < 5; s++) {
			var nw = w.replace(_SKIN_PREFIX_RE, '');
			if (!nw || nw === w) break;
			pushC(nw);
			w = nw;
		}
		var nn = g.__noname;
		var lib = (nn && nn.lib) || g.lib || null;
		if (lib && lib.characterReplace) {
			var cr = lib.characterReplace;
			for (var bk in cr) {
				var arr = cr[bk];
				if (Array.isArray(arr) && arr.indexOf(rawId) >= 0) { pushC(bk); break; }
			}
		}
		return out;
	}
	function getSkinsForHero(charId) {
		var list = [{ kind: 'orig', key: 'orig', label: '原画' }];
		if (!charId) return list;
		var cands = getSkinCandidates(charId);
		var seenKey = Object.create(null);
		if (_dynManifest && _dynManifest.heroes) {
			for (var ci = 0; ci < cands.length; ci++) {
				var dArr = _dynManifest.heroes[cands[ci]];
				if (Array.isArray(dArr) && dArr.length > 0) {
					for (var di = 0; di < dArr.length; di++) {
						var ds = dArr[di];
						var dk = 'dyn:' + ds.id;
						if (!seenKey[dk]) {
							seenKey[dk] = 1;
							list.push({ kind: 'dynamic', key: dk, label: '动皮·' + ds.name, spec: ds });
						}
					}
				}
			}
		}
		var stIdx = 0;
		for (var si = 0; si < cands.length; si++) {
			var sArr = _skinManifest[cands[si]];
			if (Array.isArray(sArr) && sArr.length > 0) {
				for (var j = 0; j < sArr.length; j++) {
					var sk = 'st:' + cands[si] + '/' + sArr[j];
					if (!seenKey[sk]) {
						seenKey[sk] = 1;
						stIdx++;
						list.push({ kind: 'static', key: sk, label: '高清皮肤 #' + stIdx, path: 'image/skin/' + cands[si] + '/' + sArr[j] });
					}
				}
			}
		}
		return list;
	}
	function getActiveSkinForHero(charId) {
		var list = getSkinsForHero(charId);
		if (!charId || list.length <= 1) return { list: list, idx: 0, skin: list[0] };
		var saved = activeSkins[charId];
		if (saved === undefined) {
			var cands = getSkinCandidates(charId);
			for (var ci = 1; ci < cands.length; ci++) {
				if (activeSkins[cands[ci]] !== undefined) { saved = activeSkins[cands[ci]]; break; }
			}
		}
		var idx = 0;
		if (saved && saved !== 'orig') {
			for (var i = 1; i < list.length; i++) {
				if (list[i].key === saved) { idx = i; break; }
			}
		} else if (saved === undefined && _hasDynamicDlc && autoDynSkin) {
			for (var di2 = 1; di2 < list.length; di2++) {
				if (list[di2].kind === 'dynamic') { idx = di2; break; }
			}
		}
		return { list: list, idx: idx, skin: list[idx] };
	}
	function setHeroSkinChoice(charId, target) {
		if (!charId) return null;
		var info = getActiveSkinForHero(charId);
		if (info.list.length <= 1) return info;
		var nextIdx = 0;
		if (typeof target === 'number') {
			nextIdx = ((target % info.list.length) + info.list.length) % info.list.length;
		} else if (typeof target === 'string') {
			for (var i = 0; i < info.list.length; i++) {
				if (info.list[i].key === target || info.list[i].label === target) { nextIdx = i; break; }
			}
		}
		var chosen = info.list[nextIdx];
		if (nextIdx === 0) activeSkins[charId] = 'orig';
		else activeSkins[charId] = chosen.key;
		writeCfg({ vita_skins: Object.assign({}, activeSkins) }, true);
		_skinVersion++;
		_charPortCache = Object.create(null);
		_dualCropCache = Object.create(null);
		_wideCropCache = Object.create(null);
		return { list: info.list, idx: nextIdx, skin: chosen };
	}
	function cycleHeroSkin(charId, delta) {
		var info = getActiveSkinForHero(charId);
		if (info.list.length <= 1) return info;
		return setHeroSkinChoice(charId, info.idx + (delta || 1));
	}
	function getDynSkinUvTex(spec, cropped, allowAsync) {
		if (!spec || !spec.path || !__nn.tex_clone_uv) return -1;
		syncTexCacheEpoch();
		var entry = _dynSkinUvCache[spec.id];
		if (!entry) {
			var base = allowAsync ? loadVfsTexAsync(spec.path, 0) : loadVfsTex(spec.path, 0);
			if (base === -2) return -2;
			if (base < 0) return -1;
			var cols0 = spec.cols || 6;
			var frames0 = spec.frames || 24;
			var rows = Math.ceil(frames0 / cols0);
			var uv0 = __nn.tex_clone_uv(base, 0.001, 0.001, 1.0 / cols0 - 0.001, 1.0 / rows - 0.001);
			entry = {
				base: base, uvTex: uv0, cropUvTex: -1, spec: spec,
				cols: cols0, frames: frames0, rows: rows,
				invCols: 1.0 / cols0, invRows: 1.0 / rows,
				epsU: 0.0015 / cols0, epsV: 0.0015 / rows,
				dur: spec.dur || 2400,
				lastFrame: -1, lastAlpha: -1, _activeStamp: 0
			};
			_dynSkinUvCache[spec.id] = entry;
			_dynEntryByTexId[uv0] = entry;
		}
		if (cropped) {
			if (entry.cropUvTex < 0) {
				var cwU = entry.invCols;
				entry.cropUvTex = __nn.tex_clone_uv(entry.base, cwU * 0.22, 0.001, cwU * 0.78, entry.invRows - 0.001);
				_dynEntryByTexId[entry.cropUvTex] = entry;
				entry.lastFrame = -1;
				entry.lastAlpha = -1;
			}
			return entry.cropUvTex;
		}
		return entry.uvTex;
	}
	function isNodeTreeVisible(id) {
		var cur = id;
		while (cur > 0) {
			if (_nodeVisById[cur] === 0) return false;
			cur = _nodeParentById[cur] || 0;
		}
		return true;
	}
	function tickDynamicSkins(nowMs) {
		if (!_hasDynamicDlc || (!__nn.tex_set_uv_blend && !__nn.tex_set_uv)) return;
		if (mainMenuOpen && !menuOpen && !inspectOpen) return;
		if (!_dynImgBindings.length) return;
		/* Mark ONLY dynamic skins actually bound to currently visible UI widgets (never freezes in gallery/idle/Guozhan, 0 CPU off-screen!) */
		var stamp = ++_dynTickStamp;
		var anyActive = false;
		for (var bi = 0; bi < _dynImgBindings.length; bi++) {
			var io = _dynImgBindings[bi];
			if (io._vis && io._dynEntry && isNodeTreeVisible(io.id)) {
				io._dynEntry._activeStamp = stamp;
				anyActive = true;
			}
		}
		if (!anyActive) return;
		var useBlend = typeof __nn.tex_set_uv_blend === 'function';
		for (var id in _dynSkinUvCache) {
			var entry = _dynSkinUvCache[id];
			if (!entry || entry.uvTex < 0 || entry._activeStamp !== stamp) continue;
			var frames = entry.frames;
			var dur = entry.dur;
			var fPos = (((nowMs % dur) + dur) % dur) / dur * frames;
			var fi = Math.floor(fPos) % frames;
			var frac = fPos - Math.floor(fPos);
			/* Smoothstep optical interpolation eliminates discrete frame stepping at locked 60 FPS! */
			var smoothF = frac * frac * (3.0 - 2.0 * frac);
			var alpha = useBlend ? Math.round(smoothF * 255.0) : 0;
			if (fi !== entry.lastFrame || Math.abs(alpha - entry.lastAlpha) >= 3) {
				entry.lastFrame = fi;
				entry.lastAlpha = alpha;
				var cols = entry.cols;
				var invCols = entry.invCols, invRows = entry.invRows;
				var epsU = entry.epsU, epsV = entry.epsV;
				var c0 = fi % cols, r0 = (fi / cols) | 0;
				var u0 = c0 * invCols + epsU, v0 = r0 * invRows + epsV;
				var u1 = (c0 + 1) * invCols - epsU, v1 = (r0 + 1) * invRows - epsV;
				if (useBlend && alpha >= 4) {
					var fi2 = (fi + 1) % frames;
					var c1 = fi2 % cols, r1 = (fi2 / cols) | 0;
					var u0b = c1 * invCols + epsU, v0b = r1 * invRows + epsV;
					var u1b = (c1 + 1) * invCols - epsU, v1b = (r1 + 1) * invRows - epsV;
					__nn.tex_set_uv_blend(entry.uvTex, u0, v0, u1, v1, u0b, v0b, u1b, v1b, alpha);
					if (entry.cropUvTex >= 0) {
						var cwU = u1 - u0, cwUb = u1b - u0b;
						__nn.tex_set_uv_blend(entry.cropUvTex, u0 + cwU * 0.22, v0, u0 + cwU * 0.78, v1,
							u0b + cwUb * 0.22, v0b, u0b + cwUb * 0.78, v1b, alpha);
					}
				} else {
					__nn.tex_set_uv(entry.uvTex, u0, v0, u1, v1);
					if (entry.cropUvTex >= 0) {
						var cwU2 = u1 - u0;
						__nn.tex_set_uv(entry.cropUvTex, u0 + cwU2 * 0.22, v0, u0 + cwU2 * 0.78, v1);
					}
				}
			}
		}
	}
	g.__nnGetSkinsForHero = getSkinsForHero;
	g.__nnSetHeroSkin = setHeroSkinChoice;
	g.__nnHasDynamicDlc = function () { return _hasDynamicDlc; };
	g.__nnAutoDynSkin = function () { return autoDynSkin; };
	g.__nnDynSkinStats = function () {
		return { mounted: _hasDynamicDlc, heroes: _dynHeroIds.length, skins: _dynUniqueSkinCount, servants: _dynServantCount };
	};
	g.__nnSetMascot = function (id) { activeMascotId = id; mascotPrefetchedId = ''; writeCfg({ vita_mascot: activeMascotId }, true); syncMascotSpec(true); };
	g.__nnSetBg = function (bgFile) { activeBgFile = bgFile; writeCfg({ vita_bg: activeBgFile }, true); applyBgImage(); };

	var CHAR_PREFIX_RE = /^(?:gz_|new_|jun_|jin_|re_|old_|sp_|sb_|xin_|tw_|dc_|ol_|ws_|mb_|pk_|yj_|jsrg_|clan_|pot_|star_|std_|drag_|x_|v_|yao_|hm_|ps_|pe_|ns_|ty_|yl_|yue_|two_|one_|hr_|xj_|qq_|cx_|wn_|zh_|diy_|shinin_|awaken_|dm_|jd_|ym_|db_|key_|vtb_|boss_|chess_|stone_|tafang_|versus_)/;
	var _charReplaceRev = null;
	var _charReplaceSrc = null;
	function getCharReplaceBase(rawId, lib) {
		if (!lib || !lib.characterReplace) return '';
		if (_charReplaceSrc !== lib.characterReplace) {
			_charReplaceSrc = lib.characterReplace;
			_charReplaceRev = Object.create(null);
			for (var bk in _charReplaceSrc) {
				var arr = _charReplaceSrc[bk];
				if (Array.isArray(arr)) {
					for (var i = 0; i < arr.length; i++) {
						if (arr[i] && !_charReplaceRev[arr[i]]) _charReplaceRev[arr[i]] = bk;
					}
				}
			}
		}
		return (_charReplaceRev && _charReplaceRev[rawId]) || '';
	}

	function loadCharPortrait(charId, radius, allowAsync, staticOnly) {
		if (!charId) return -1;
		syncTexCacheEpoch();
		var r = radius || 0;
		var nn = g.__noname;
		var lib = (nn && nn.lib) || g.lib || null;
		var curM = (lib && lib.config && lib.config.mode) || '';
		var cKey = (staticOnly ? 's:' : '') + r + ':' + _skinVersion + ':' + curM + ':' + charId;
		if (cKey in _charPortCache) return _charPortCache[cKey];
		var loader = allowAsync ? loadVfsTexAsync : loadVfsTex;

		var skAct = getActiveSkinForHero(charId).skin;
		if (!staticOnly && skAct && skAct.kind === 'dynamic') {
			var dtid = getDynSkinUvTex(skAct.spec, false, allowAsync);
			if (dtid === -2) return -2;
			if (dtid >= 0) { _charPortCache[cKey] = dtid; return dtid; }
		} else if (skAct && skAct.kind === 'static') {
			var stid = loader(skAct.path, r);
			if (stid === -2) return -2;
			if (stid >= 0) { _charPortCache[cKey] = stid; return stid; }
		}

		var rawId = String(charId);
		var chInfo = (lib && lib.character && lib.character[rawId]) || null;
		var pathTries = [];
		var nameTries = [];
		var modeHints = [];
		var seenPath = Object.create(null);
		var seenName = Object.create(null);
		function addPath(p) {
			if (!p || typeof p !== 'string') return;
			var s = p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '');
			if (!seenPath[s]) { seenPath[s] = 1; pathTries.push(s); }
			var jpg = s.replace(/\.(?:png|jpeg|webp)$/i, '.jpg');
			if (!seenPath[jpg]) { seenPath[jpg] = 1; pathTries.push(jpg); }
		}
		function addName(nm) {
			if (!nm || typeof nm !== 'string') return;
			if (!seenName[nm]) { seenName[nm] = 1; nameTries.push(nm); }
		}
		function addModeHint(m) {
			if (m && modeHints.indexOf(m) < 0) modeHints.push(m);
		}

		/* 1. Official upstream polyfill.ts setBackground() resolution:
		 *    chInfo.img + chInfo.trashBin (`img:`, `character:`, `mode:`, `ext:`) + `mode::name` + `gz_shibing*`! */
		if (rawId.indexOf('::') >= 0) {
			var sp2 = rawId.split('::');
			addModeHint(sp2[0]);
			addName(sp2[1]);
		}
		if (chInfo) {
			if (typeof chInfo.img === 'string' && chInfo.img) addPath(chInfo.img);
			var tags = Array.isArray(chInfo.trashBin) ? chInfo.trashBin : (Array.isArray(chInfo[4]) ? chInfo[4] : null);
			if (tags) {
				for (var ti = 0; ti < tags.length; ti++) {
					var tv = tags[ti];
					if (typeof tv !== 'string') continue;
					if (tv.indexOf('img:') === 0) addPath(tv.slice(4));
					else if (tv.indexOf('character:') === 0) addName(tv.slice(10));
					else if (tv.indexOf('mode:') === 0) addModeHint(tv.slice(5));
					else if (tv.indexOf('ext:') === 0) addPath('extension/' + tv.slice(4));
				}
			}
		}
		if (rawId.indexOf('gz_shibing') === 0) addName(rawId.slice(3, 11));
		addName(rawId);

		/* 2. Step-by-step upstream variant prefix stripping (handles `gz_new_jin_*`, `x_yao_*`, `ol_sb_*`, `re_sp_*`, etc.) */
		var walk = rawId;
		for (var step = 0; step < 5; step++) {
			var nextW = walk.replace(CHAR_PREFIX_RE, '');
			if (!nextW || nextW === walk) break;
			addName(nextW);
			walk = nextW;
		}
		/* 3. O(1) upstream `lib.characterReplace` base-general fallback (e.g., `yao_yuanshu` -> `yuanshu`) */
		var crBase = getCharReplaceBase(rawId, lib);
		if (crBase) addName(crBase);

		/* Try explicit `img:` paths first */
		for (var pi = 0; pi < pathTries.length; pi++) {
			var ptid = loader(pathTries[pi], r);
			if (ptid === -2) return -2;
			if (ptid >= 0) { _charPortCache[cKey] = ptid; return ptid; }
		}
		/* Try standard `image/character/<name>.jpg` */
		for (var ni = 0; ni < nameTries.length; ni++) {
			var tid = loader('image/character/' + nameTries[ni] + '.jpg', r);
			if (tid === -2) return -2;
			if (tid >= 0) { _charPortCache[cKey] = tid; return tid; }
		}
		/* Try mode-specific character directories (hints + current mode + boss/stone/versus/chess/tafang) */
		if (curM) addModeHint(curM);
		var fallModes = ['boss', 'stone', 'versus', 'chess', 'tafang'];
		for (var mi = 0; mi < fallModes.length; mi++) addModeHint(fallModes[mi]);
		for (var m = 0; m < modeHints.length; m++) {
			for (var j = 0; j < nameTries.length; j++) {
				var mtid = loader('image/mode/' + modeHints[m] + '/character/' + nameTries[j] + '.jpg', r);
				if (mtid === -2) return -2;
				if (mtid >= 0) { _charPortCache[cKey] = mtid; return mtid; }
			}
		}
		/* Official upstream silhouette fallback (`polyfill.ts:229`) — guarantees ZERO blank black cards! */
		var sex = (chInfo && (chInfo.sex || chInfo[0])) || 'male';
		if (sex !== 'male' && sex !== 'female' && sex !== 'double') sex = 'male';
		var fbTid = loader('image/character/default_silhouette_' + sex + '.jpg', r);
		if (fbTid === -2) return -2;
		_charPortCache[cKey] = fbTid;
		return fbTid;
	}

	function loadCharPortraitCropped(charId, allowAsync) {
		if (!charId) return -1;
		syncTexCacheEpoch();
		var ck = _skinVersion + ':' + charId;
		if (ck in _dualCropCache) return _dualCropCache[ck];
		var skAct = getActiveSkinForHero(charId).skin;
		if (skAct && skAct.kind === 'dynamic') {
			var dCrop = getDynSkinUvTex(skAct.spec, true, allowAsync);
			if (dCrop === -2) return -2;
			if (dCrop >= 0) { _dualCropCache[ck] = dCrop; return dCrop; }
		}
		var base = loadCharPortrait(charId, 0, allowAsync, true);
		if (base === -2) return -2;
		if (base < 0) { _dualCropCache[ck] = -1; return -1; }
		var cropped = __nn.tex_clone_uv ? __nn.tex_clone_uv(base, 0.22, 0.0, 0.78, 1.0) : base;
		_dualCropCache[ck] = cropped;
		return cropped;
	}

	function loadCharPortraitWide(charId, v0, v1, allowAsync) {
		if (!charId) return -1;
		syncTexCacheEpoch();
		var key = _skinVersion + ':' + v0 + ':' + v1 + ':' + charId;
		if (key in _wideCropCache) return _wideCropCache[key];
		/* Wide/board thumbnails MUST use static HD portraits (never raw multi-frame dynamic spritesheets!) */
		var base = loadCharPortrait(charId, 0, allowAsync !== false, true);
		if (base === -2) return getCardbackTex().tex;
		if (base < 0) { _wideCropCache[key] = -1; return -1; }
		var cropped = __nn.tex_clone_uv ? __nn.tex_clone_uv(base, 0.0, v0, 1.0, v1) : base;
		_wideCropCache[key] = cropped;
		return cropped;
	}

	function resolveTenYearCardKey(cardObj) {
		if (!cardObj || !cardObj.name) return '';
		var nm = String(cardObj.name);
		var nat = cardObj.nature ? String(cardObj.nature) : '';
		if (nm === 'sha') {
			if (nat.indexOf('fire') >= 0) return 'huosha';
			if (nat.indexOf('thunder') >= 0) return 'leisha';
			if (nat.indexOf('ice') >= 0) return 'bingsha';
			if (nat.indexOf('stab') >= 0) return 'cisha';
			if (nat.indexOf('kami') >= 0) return 'shensha';
			return 'sha';
		}
		if (nm === 'dayuan') return 'dawan';
		return nm;
	}

	function loadCardArt(cardObj, allowAsync) {
		if (_texEpochFrame !== _curFrameId) syncTexCacheEpoch();
		var nm = cardObj && cardObj.name ? String(cardObj.name) : '';
		var nat = cardObj && cardObj.nature ? String(cardObj.nature) : '';
		var cacheK = nm + '|' + nat;
		if (cacheK in _cardArtCache) return _cardArtCache[cacheK];
		var useAsync = (allowAsync !== false);
		var loader = useAsync ? loadVfsTexAsync : loadVfsTex;
		var res = null;
		var tyKey = resolveTenYearCardKey(cardObj);
		if (tyKey) {
			var tid = loader('image/card_ty/' + tyKey + '.png', 0);
			if (tid === -2) return { tex: getCardbackTex().tex, isTenYear: false, key: 'pend:' + cacheK };
			if (tid >= 0) res = { tex: tid, isTenYear: true, key: 'ty:' + tyKey };
		}
		if (!res && nm) {
			var u = loader('image/card/' + nm + '.jpg', 5);
			if (u === -2) return { tex: getCardbackTex().tex, isTenYear: false, key: 'pend:' + cacheK };
			if (u >= 0) res = { tex: u, isTenYear: false, key: 'up:' + nm };
			else {
				var curM = (g.lib && g.lib.config && g.lib.config.mode) || '';
				var cardModes = [];
				if (curM) cardModes.push(curM);
				var cFalls = ['stone', 'boss', 'chess'];
				for (var cm = 0; cm < cFalls.length; cm++) if (cFalls[cm] !== curM) cardModes.push(cFalls[cm]);
				for (var ci = 0; ci < cardModes.length; ci++) {
					var mu = loader('image/mode/' + cardModes[ci] + '/card/' + nm + '.jpg', 5);
					if (mu === -2) return { tex: getCardbackTex().tex, isTenYear: false, key: 'pend:' + cacheK };
					if (mu >= 0) { res = { tex: mu, isTenYear: false, key: 'mup:' + cardModes[ci] + ':' + nm }; break; }
				}
			}
		}
		if (!res) {
			var fb = loadVfsTex('image/card_ty/basic.png', 0);
			res = (fb >= 0) ? { tex: fb, isTenYear: false, key: 'ty:basic' }
				: { tex: loadVfsTex('theme/simple/card.png', 5), isTenYear: false, key: 'up:simple' };
		}
		_cardArtCache[cacheK] = res;
		return res;
	}

	function campSpriteForGroup(grp) {
		switch (grp) {
			case 'shu':  return AT('camp_shu');
			case 'wei':  return AT('camp_wei');
			case 'wu':   return AT('camp_wu');
			case 'qun':  return AT('camp_qun');
			case 'shen': return AT('camp_shen');
			case 'jin':  return AT('camp_jin');
			case 'ye':   return AT('camp_ye');
			default:     return AT('camp_qun');
		}
	}

	function idSpriteForRole(id, mode) {
		if (mode === 'doudizhu') {
			if (id === 'zhu' || id === 'dizhu') return AT('id_dizhu');
			if (id === 'fan' || id === 'nongmin') return AT('id_nongmin');
		}
		switch (id) {
			case 'zhu':
			case 'rZhu':
			case 'bZhu':    return AT('id_zhu');
			case 'zhong':
			case 'mingzhong':
			case 'rZhong':
			case 'bZhong':
			case 'rYe':
			case 'bYe':
			case 'friend':
			case true:      return AT('id_zhong');
			case 'fan':
			case 'enemy':
			case false:     return AT('id_fan');
			case 'nei':
			case 'rNei':
			case 'bNei':    return AT('id_nei');
			case 'dizhu':   return AT('id_dizhu');
			case 'nongmin': return AT('id_nongmin');
			default:        return AT('id_unknown');
		}
	}

	function deadSpriteForPlayer(p, mode) {
		if (!p) return AT('dead_enemy');
		var pid = p.identity;
		if (mode === 'doudizhu') {
			if (pid === 'zhu' || pid === 'dizhu') return AT('dead_dizhu');
			if (pid === 'fan' || pid === 'nongmin') return AT('dead_nongmin');
		}
		if (pid === 'zhu' || pid === 'rZhu' || pid === 'bZhu') return AT('dead_zhu');
		if (pid === 'zhong' || pid === 'mingzhong' || pid === 'rZhong' || pid === 'bZhong' || pid === 'rYe' || pid === 'bYe') return AT('dead_zhong');
		if (pid === 'fan') return AT('dead_fan');
		if (pid === 'nei' || pid === 'rNei' || pid === 'bNei') return AT('dead_nei');
		if (pid === 'dizhu') return AT('dead_dizhu');
		if (pid === 'nongmin') return AT('dead_nongmin');
		switch (p.group) {
			case 'wei':  return AT('dead_wei');
			case 'shu':  return AT('dead_shu');
			case 'wu':   return AT('dead_wu');
			case 'qun':  return AT('dead_qun');
			case 'jin':  return AT('dead_jin');
			case 'shen': return AT('dead_boss');
			default:     return AT('dead_enemy');
		}
	}

	var _rarityMap = null;
	var _raritySrcRef = null;
	var _raritySrcLen = -1;
	var _RARITY_LABELS = { legend: '传说', epic: '史诗', rare: '精品', junk: '普通', common: '普通' };
	function ensureRarityMap(lib) {
		var rank = lib && lib.rank && lib.rank.rarity;
		if (!rank) return null;
		var curLen = (rank.legend ? rank.legend.length : 0) + (rank.epic ? rank.epic.length : 0) +
			(rank.rare ? rank.rare.length : 0) + (rank.junk ? rank.junk.length : 0);
		if (_rarityMap && _raritySrcRef === rank && _raritySrcLen === curLen) return _rarityMap;
		var m = Object.create(null);
		var tiers = ['junk', 'rare', 'epic', 'legend'];
		for (var ti = 0; ti < tiers.length; ti++) {
			var k = tiers[ti], arr = rank[k];
			if (!Array.isArray(arr)) continue;
			for (var ai = 0; ai < arr.length; ai++) m[arr[ai]] = k;
		}
		_rarityMap = m;
		_raritySrcRef = rank;
		_raritySrcLen = curLen;
		return m;
	}
	function raritySpriteForChar(charId, lib) {
		var r = 'common';
		try {
			var rmap = ensureRarityMap(lib);
			if (rmap && rmap[charId]) r = rmap[charId];
			if (r === 'common' && /^shen_/.test(charId)) r = 'legend';
			else if (r === 'common' && /^(?:sb_|re_|ol_|sp_|mobile_)/.test(charId)) r = 'epic';
		} catch (e) {}
		return { key: r, tex: AT('rarity_' + r), label: _RARITY_LABELS[r] || '普通' };
	}

	function groupColorInfo(grp) {
		switch (grp) {
			case 'shu':     return { name: '蜀势力', bg: 0xdd96221c, rim: 0xffd86c58 };
			case 'wei':     return { name: '魏势力', bg: 0xdd1e497a, rim: 0xff6cb4ff };
			case 'wu':      return { name: '吴势力', bg: 0xdd1e683a, rim: 0xff6ce098 };
			case 'qun':     return { name: '群势力', bg: 0xdd6e5b1e, rim: 0xffe4c468 };
			case 'shen':    return { name: '神势力', bg: 0xdd7c5412, rim: 0xffffd860 };
			case 'jin':     return { name: '晋势力', bg: 0xdd5a2c7c, rim: 0xffc88cff };
			case 'ye':      return { name: '野心家', bg: 0xdd5e2c60, rim: 0xffd894e8 };
			case 'unknown': return { name: '暗置',   bg: 0xdd3a3632, rim: 0xffa8a090 };
			default:        return { name: '群势力', bg: 0xdd484440, rim: 0xffc0b8a8 };
		}
	}

	// --- PocketJS Node Builders (Dirty-Tracked for 60 FPS Zero-Redundant-Write) ---
	function makeBox(parentId, x, y, w, h, opts) {
		var id = __nn.pk_create(P.VIEW);
		B.setU32(id, P.POS_TYPE, 1);
		B.setF32(id, P.INSET_L, x);
		B.setF32(id, P.INSET_T, y);
		B.setF32(id, P.WIDTH, w);
		B.setF32(id, P.HEIGHT, h);
		if (opts) {
			if (opts.bg !== undefined) B.setColor(id, P.BG_COLOR, opts.bg);
			if (opts.gradFrom !== undefined) B.setColor(id, P.GRAD_FROM, opts.gradFrom);
			if (opts.gradTo !== undefined) B.setColor(id, P.GRAD_TO, opts.gradTo);
			if (opts.gradDir !== undefined) B.setU32(id, P.GRAD_DIR, opts.gradDir);
			if (opts.radius !== undefined) B.setF32(id, P.RADIUS, opts.radius);
			if (opts.borderColor !== undefined) B.setColor(id, P.BORDER_COLOR, opts.borderColor);
			if (opts.borderWidth !== undefined) B.setF32(id, P.BORDER_WIDTH, opts.borderWidth);
			if (opts.zIndex !== undefined) B.setU32(id, P.Z_INDEX, opts.zIndex);
			if (opts.hidden) B.setU32(id, P.DISPLAY, 1);
			if (opts.hitPass) B.setU32(id, P.HIT_PASS, 1);
			if (opts.clip) B.setU32(id, P.OVERFLOW, 1);
		}
		B.insert(parentId, id, 0);
		if (B.setLayoutMode) B.setLayoutMode(id, 2); /* Zero-Taffy LAYOUT_FORMULA: eliminates full-tree relayout on animations! */
		_nodeParentById[id] = parentId;
		_nodeVisById[id] = (opts && opts.hidden) ? 0 : 1;
		return id;
	}

	function makeImage(parentId, x, y, w, h, opts) {
		var id = __nn.pk_create(P.IMAGE);
		B.setU32(id, P.POS_TYPE, 1);
		B.setF32(id, P.INSET_L, x);
		B.setF32(id, P.INSET_T, y);
		B.setF32(id, P.WIDTH, w);
		B.setF32(id, P.HEIGHT, h);
		B.setU32(id, P.HIT_PASS, 1);
		if (opts) {
			if (opts.radius !== undefined) B.setF32(id, P.RADIUS, opts.radius);
			if (opts.hidden) B.setU32(id, P.DISPLAY, 1);
			if (opts.zIndex !== undefined) B.setU32(id, P.Z_INDEX, opts.zIndex);
			if (opts.tex !== undefined && opts.tex >= 0) B.setImage(id, opts.tex);
		}
		B.insert(parentId, id, 0);
		if (B.setLayoutMode) B.setLayoutMode(id, 2); /* Zero-Taffy LAYOUT_FORMULA leaf! */
		_nodeParentById[id] = parentId;
		_nodeVisById[id] = (opts && opts.hidden) ? 0 : 1;
		return { id: id, _vis: (opts && opts.hidden) ? 0 : 1, _tex: (opts && opts.tex !== undefined) ? opts.tex : -1, _key: '', _x: x, _y: y, _w: w, _h: h, _dynEntry: null };
	}

	function makeText(parentId, x, y, w, h, text, slot, colorArgb, align) {
		var id = __nn.pk_create(P.TEXT);
		B.setU32(id, P.POS_TYPE, 1);
		B.setF32(id, P.INSET_L, x);
		B.setF32(id, P.INSET_T, y);
		B.setF32(id, P.WIDTH, w);
		B.setF32(id, P.HEIGHT, h);
		B.setU32(id, P.FONT_SLOT, slot !== undefined ? slot : 1);
		B.setColor(id, P.TEXT_COLOR, colorArgb !== undefined ? colorArgb : 0xffffffff);
		B.setU32(id, P.TEXT_ALIGN, align !== undefined ? align : 0);
		B.setU32(id, P.HIT_PASS, 1);
		__nn.pk_set_text(id, text || '');
		B.insert(parentId, id, 0);
		if (B.setLayoutMode) B.setLayoutMode(id, 2); /* Zero-Taffy LAYOUT_FORMULA leaf! */
		return { id: id, _vis: 1, _x: x, _y: y, _w: w, _h: h, lastText: text || '', lastColor: colorArgb !== undefined ? colorArgb : 0xffffffff, lastSlot: slot !== undefined ? slot : 1 };
	}

	function setVisible(obj, vis) {
		var v = vis ? 1 : 0;
		if (obj._vis === v) return;
		obj._vis = v;
		_nodeVisById[obj.id] = v;
		B.setU32(obj.id, P.DISPLAY, v ? 0 : 1);
	}
	function setPos(obj, x, y) {
		if (obj._x !== x) { obj._x = x; B.setF32(obj.id, P.INSET_L, x); }
		if (obj._y !== y) { obj._y = y; B.setF32(obj.id, P.INSET_T, y); }
	}
	function setRect(obj, x, y, w, h) {
		setPos(obj, x, y);
		if (obj._w !== w) { obj._w = w; B.setF32(obj.id, P.WIDTH, w); }
		if (obj._h !== h) { obj._h = h; B.setF32(obj.id, P.HEIGHT, h); }
	}
	function setImageKey(imgObj, key, texId) {
		if (texId >= 0) {
			if (imgObj._key !== key || imgObj._tex !== texId) {
				imgObj._key = key;
				imgObj._tex = texId;
				B.setImage(imgObj.id, texId);
			}
			var dEnt = _dynEntryByTexId[texId] || null;
			if (imgObj._dynEntry !== dEnt) {
				if (imgObj._dynEntry && !dEnt) {
					var bIdx = _dynImgBindings.indexOf(imgObj);
					if (bIdx >= 0) _dynImgBindings.splice(bIdx, 1);
				} else if (!imgObj._dynEntry && dEnt) {
					_dynImgBindings.push(imgObj);
				}
				imgObj._dynEntry = dEnt;
			}
			setVisible(imgObj, true);
		} else {
			setVisible(imgObj, false);
		}
	}
	function setText(t, str, colorArgb, slot) {
		var s = String(str == null ? '' : str);
		if (t.lastText !== s) { t.lastText = s; __nn.pk_set_text(t.id, s); }
		if (colorArgb !== undefined && t.lastColor !== colorArgb) {
			t.lastColor = colorArgb; B.setColor(t.id, P.TEXT_COLOR, colorArgb);
		}
		if (slot !== undefined && t.lastSlot !== slot) {
			t.lastSlot = slot; B.setU32(t.id, P.FONT_SLOT, slot);
		}
	}
	function setBoxColors(obj, bg, bc, bw) {
		if (bg !== undefined && obj._bg !== bg) { obj._bg = bg; B.setColor(obj.id, P.BG_COLOR, bg); }
		if (bc !== undefined && obj._bc !== bc) { obj._bc = bc; B.setColor(obj.id, P.BORDER_COLOR, bc); }
		if (bw !== undefined && obj._bw !== bw) { obj._bw = bw; B.setF32(obj.id, P.BORDER_WIDTH, bw); }
	}

	var _stripCleanRe = /[\uFE00-\uFE0F\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD\t\r\n]/;
	function stripHtml(s) {
		if (s == null || s === '') return '';
		var str = String(s);
		var hasTag = str.indexOf('<') >= 0;
		var hasEnt = str.indexOf('&') >= 0;
		if (!hasTag && !hasEnt && !_stripCleanRe.test(str) && str.indexOf('  ') < 0) {
			return (str.charCodeAt(0) === 32 || str.charCodeAt(str.length - 1) === 32) ? str.trim() : str;
		}
		if (hasTag) str = str.replace(/<[^>]*>/g, '');
		if (hasEnt) str = str.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
		return str.replace(/[\uFE00-\uFE0F\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
			.replace(/\s+/g, ' ').trim();
	}
	var _vertCache = Object.create(null);
	var _vertCacheCount = 0;
	function toVerticalChars(str, maxChars) {
		if (!str) return '';
		var k = (maxChars || 0) + ':' + str;
		if (k in _vertCache) return _vertCache[k];
		var s = String(str).replace(/\s+/g, '');
		if (maxChars && s.length > maxChars) s = s.slice(0, maxChars);
		var out = s.split('').join('\n');
		if (_vertCacheCount >= 512) { _vertCache = Object.create(null); _vertCacheCount = 0; }
		_vertCache[k] = out;
		_vertCacheCount++;
		return out;
	}
	function wrapCjkLines(str, maxPerLine, maxLines) {
		var clean = stripHtml(str);
		var out = [];
		var cur = '';
		var w = 0;
		for (var i = 0; i < clean.length; i++) {
			var ch = clean[i];
			var cw = ch.charCodeAt(0) > 127 ? 1 : 0.55;
			if (w + cw > maxPerLine && cur.length > 0) {
				out.push(cur);
				if (out.length >= maxLines) return out;
				cur = ch; w = cw;
			} else {
				cur += ch; w += cw;
			}
		}
		if (cur.length > 0 && out.length < maxLines) out.push(cur);
		return out;
	}
	function suitSymbol(suit) {
		switch (suit) {
			case 'spade':   return '♠';
			case 'heart':   return '♥';
			case 'club':    return '♣';
			case 'diamond': return '♦';
			default: return '';
		}
	}
	function suitColor(suit) {
		return (suit === 'heart' || suit === 'diamond') ? 0xffc8241c : 0xff16161a;
	}
	function cardNumStr(n) {
		if (n === 1) return 'A';
		if (n === 11) return 'J';
		if (n === 12) return 'Q';
		if (n === 13) return 'K';
		return n ? String(n) : '';
	}
	function translateChar(id, get, lib) {
		if (!id) return '';
		var t = (get && typeof get.translation === 'function') ? get.translation(id) : '';
		if (t && t !== id) return stripHtml(t);
		var fb = resolveFallbackChineseName(String(id), lib);
		if (fb) return stripHtml(fb);
		return String(id).replace(/^gz_/, '');
	}

	// --- Active User Settings ---
	var initCfg = readCfg();
	var activeBgFile = initCfg.vita_bg || 'ol_bg.jpg';
	(function () {
		var okBg = false;
		for (var bi0 = 0; bi0 < BG_PRESETS.length; bi0++) {
			if (BG_PRESETS[bi0].file === activeBgFile) { okBg = true; break; }
		}
		if (!okBg) activeBgFile = 'ol_bg.jpg';
	})();
	var activeMascotId = (initCfg.vita_mascot !== undefined) ? initCfg.vita_mascot : 'zhenji';
	(function () {
		var okMas = false;
		for (var mi0 = 0; mi0 < MASCOT_PRESETS.length; mi0++) {
			if (MASCOT_PRESETS[mi0].id === activeMascotId) { okMas = true; break; }
		}
		if (!okMas) activeMascotId = 'zhenji';
	})();
	var activeVfxLevel = (initCfg.vita_vfx !== undefined) ? (initCfg.vita_vfx | 0) : 2;
	var activeThemeId = initCfg.theme || 'simple';
	var activeHpStyle = initCfg.hp_style || 'glass';
	var activeCardbackStyle = initCfg.cardback_style || 'liusha';
	var rawInitBgm = initCfg.background_music;
	var activeBgmFile = (rawInitBgm === 'music_off' || rawInitBgm === 'off') ? 'music_default.mp3' : (rawInitBgm || 'music_default.mp3');
	var activeBgmOn = (initCfg.vita_bgm_on !== undefined) ? !!initCfg.vita_bgm_on : (rawInitBgm !== 'music_off' && rawInitBgm !== 'off');
	var activeBgmVol = (initCfg.vita_bgm_vol !== undefined && (initCfg.vita_bgm_vol | 0) > 0) ? Math.max(25, Math.min(100, initCfg.vita_bgm_vol | 0)) : 75;
	var activeSfxOn = (initCfg.vita_sfx_on !== undefined) ? !!initCfg.vita_sfx_on : true;
	var activeSfxVol = (initCfg.vita_sfx_vol !== undefined && (initCfg.vita_sfx_vol | 0) > 0) ? Math.max(25, Math.min(100, initCfg.vita_sfx_vol | 0)) : 100;
	function syncAudioGains() {
		g.__nnBgmGain = (activeBgmOn && activeBgmFile !== 'off') ? (activeBgmVol / 100.0) : 0.0;
		g.__nnSfxGain = activeSfxOn ? (activeSfxVol / 100.0) : 0.0;
	}
	syncAudioGains();
	var activeSortMode = initCfg.sort || 'type_sort';
	var bgmStarted = false;

	// Live Appearance Helpers (cached singleton results -> ZERO per-frame object allocations!)
	var _hpTexResCache = Object.create(null);
	var _cbTexResCache = Object.create(null);
	function getHpTex(hp, lost) {
		var lvl = lost ? 4 : (hp <= 1 ? 3 : (hp <= 2 ? 2 : 1));
		var style = activeHpStyle || 'glass';
		var ck = _skinVersion + ':' + style + ':' + lvl;
		var cached = _hpTexResCache[ck];
		if (cached) return cached;
		var out;
		if (style !== 'glass') {
			var tid = loadVfsTex('theme/style/hp/image/' + style + lvl + '.png', 0);
			if (tid >= 0) out = { key: style + ':' + lvl, tex: tid };
		}
		if (!out) {
			var ak = lost ? 'hp_lost' : (hp <= 1 ? 'hp_low' : (hp <= 2 ? 'hp_mid' : 'hp_high'));
			out = { key: 'glass:' + ak, tex: AT(ak) };
		}
		_hpTexResCache[ck] = out;
		return out;
	}
	function getCardbackTex() {
		var style = activeCardbackStyle || 'liusha';
		var ck = _skinVersion + ':' + style;
		var cached = _cbTexResCache[ck];
		if (cached) return cached;
		var out;
		if (style !== 'liusha') {
			var tid = loadVfsTex('theme/style/cardback/image/' + style + '.png', 4);
			if (tid >= 0) out = { key: 'cb:' + style, tex: tid };
		}
		if (!out) out = { key: 'cb:liusha', tex: AT('cardback') };
		_cbTexResCache[ck] = out;
		return out;
	}
	function getThemePalette() {
		if (activeThemeId === 'music') {
			return { panelBg: 0xf4161c26, border: 0xbb7ca0c8, accent: 0xff78c8ff, cardBg: 0xd81d2534, tipBg: 0xf2141a24 };
		}
		if (activeThemeId === 'woodden') {
			return { panelBg: 0xf4221810, border: 0xc8cfa054, accent: 0xfff0c464, cardBg: 0xd82b1f15, tipBg: 0xf21e150e };
		}
		return { panelBg: 0xf41a1510, border: 0xbbcaa058, accent: 0xfff0c86c, cardBg: 0xd8241d17, tipBg: 0xf218130e };
	}
	var _uiModalsOpen = false;
	var allyHandOpen = false;
	var cardInspectOpen = false;
	function isAnyModalOpen() {
		return !!(mainMenuOpen || menuOpen || inspectOpen || cardInspectOpen || logOpen || pileOpen || overOpen || moveActive || zonePickActive || allyHandOpen);
	}

	// ============================================================================
	// 1. Root Stage + Carved Dragon Background + Animated Bottom-Right Mascot
	// ============================================================================
	var root = __nn.pk_root();
	var stage = makeBox(root, 0, 0, 960, 544, { bg: 0xff1a1510 });
	var bgImg = makeImage(stage, 0, 0, 960, 544, { hidden: true });
	var mmBgImg = null;
	function applyBgImage() {
		var tid = loadVfsTex('image/background/' + activeBgFile, 0);
		if (tid < 0) tid = loadVfsTex('image/background/ol_bg.jpg', 0);
		if (tid >= 0) {
			setImageKey(bgImg, activeBgFile, tid);
			if (mmBgImg) setImageKey(mmBgImg, activeBgFile, tid);
		}
	}
	applyBgImage();

	// Animated Shousha Mascot (`甄姬-才颜双绝` / `貂蝉-玉婵仙子` / `小杀`, native crisp 1:1~1.2x zero-alloc UV animation!)
	var mascotImg = makeImage(stage, 706, 294, 192, 250, { hidden: true, zIndex: 9 });
	var mascotCurId = '';
	var mascotSpec = null;
	var mascotBaseTex = -1;
	var mascotUvTex = -1;
	var mascotLastFrame = -1;
	var mascotLastAlpha = -1;
	var mascotPrefetchedId = '';
	function syncMascotSpec(allowAsync) {
		if (mascotCurId === activeMascotId) return;
		var spec = null;
		for (var i = 0; i < MASCOT_PRESETS.length; i++) {
			if (MASCOT_PRESETS[i].id === activeMascotId) { spec = MASCOT_PRESETS[i]; break; }
		}
		if (!spec || !spec.path || spec.id === 'off') {
			mascotCurId = activeMascotId;
			mascotSpec = null;
			mascotLastFrame = -1;
			mascotLastAlpha = -1;
			setVisible(mascotImg, false);
			return;
		}
		var bTex = allowAsync ? loadVfsTexAsync(spec.path, 0) : loadVfsTex(spec.path, 0);
		if (bTex === -2) {
			/* Decoding on Core 1 asynchronously: keep invisible for 1-2 frames -> ZERO Frame #1 / switch stall! */
			setVisible(mascotImg, false);
			return;
		}
		mascotCurId = activeMascotId;
		mascotSpec = spec;
		mascotLastFrame = -1;
		mascotLastAlpha = -1;
		mascotBaseTex = bTex;
		if (mascotBaseTex >= 0 && __nn.tex_clone_uv) {
			var rows = Math.ceil(mascotSpec.frames / mascotSpec.cols);
			if (mascotSpec.id in _mascotUvCache) {
				mascotUvTex = _mascotUvCache[mascotSpec.id];
			} else {
				mascotUvTex = __nn.tex_clone_uv(mascotBaseTex, 0.0, 0.0, 1.0 / mascotSpec.cols, 1.0 / rows);
				_mascotUvCache[mascotSpec.id] = mascotUvTex;
			}
			setRect(mascotImg, mascotSpec.x, mascotSpec.y, mascotSpec.w, mascotSpec.h);
			setImageKey(mascotImg, 'mascot:' + mascotSpec.id, mascotUvTex);
			setVisible(mascotImg, true);
		} else {
			setVisible(mascotImg, false);
		}
	}
	function tickMascot(nowMs, hideForModal) {
		if (hideForModal) {
			/* Never synchronously load the 4 MiB mascot sheet on Frame #1 behind the Mode Cover!
			 * Instead prefetch it asynchronously on Core 1 so it's ALREADY warm in VRAM on entering battle! */
			setVisible(mascotImg, false);
			if (mascotPrefetchedId !== activeMascotId && activeMascotId !== 'off' && typeof __nn.tex_prefetch === 'function') {
				mascotPrefetchedId = activeMascotId;
				for (var mi = 0; mi < MASCOT_PRESETS.length; mi++) {
					if (MASCOT_PRESETS[mi].id === activeMascotId && MASCOT_PRESETS[mi].path) {
						__nn.tex_prefetch(MASCOT_PRESETS[mi].path, 1, 0);
						break;
					}
				}
			}
			return;
		}
		syncMascotSpec(true);
		if (!mascotSpec || mascotSpec.id === 'off' || mascotUvTex < 0) return;
		setVisible(mascotImg, true);
		/* Pure single-pass UV stepping (NO 2-pass crossfade on semi-transparent clouds/glows -> ZERO alpha-strobe flicker!).
		 * Smoothness comes natively from full 108f/96f/40f/48f (20-24 FPS) BC3+LZ4 spritesheets! */
		var frames = mascotSpec.frames || 24;
		var dur = mascotSpec.dur || 2400;
		var fi = Math.floor((((nowMs % dur) + dur) % dur) / dur * frames) % frames;
		if (fi !== mascotLastFrame) {
			mascotLastFrame = fi;
			var cols = mascotSpec.cols;
			var rows = Math.ceil(frames / cols);
			var epsU = 0.0012 / cols;
			var epsV = 0.0012 / rows;
			var c = fi % cols;
			var r = (fi / cols) | 0;
			__nn.tex_set_uv(mascotUvTex, c / cols + epsU, r / rows + epsV, (c + 1) / cols - epsU, (r + 1) / rows - epsV);
		}
	}

	// ============================================================================
	// 2. Top Shousha HUD (Mission Objective + Timer/Round + Gold Deck + `+` Menu + `#system` Bar)
	// ============================================================================
	// Top-Left Mission HUD (clicking opens 2-tab 实时记牌器, preserving Phase 7 UX too!)
	var pilePill = makeBox(stage, 8, 4, 158, 54, { bg: 0x66120e0a, radius: 6, borderColor: 0x44b49658, borderWidth: 1, zIndex: 14, clip: 1 });
	var missionIco = makeImage(pilePill, 4, 5, 24, 24, { tex: AT('id_unknown') });
	var missionRolesT = makeText(pilePill, 32, 4, 122, 16, '', 6, 0xffffecc0, 0);
	var missionZhuT   = makeText(pilePill, 31, 4, 31, 16, '主×1', 6, 0xffff6452, 0);
	var missionZhongT = makeText(pilePill, 62, 4, 31, 16, '忠×2', 6, 0xffffc846, 0);
	var missionFanT   = makeText(pilePill, 93, 4, 31, 16, '反×4', 6, 0xff5ce07e, 0);
	var missionNeiT   = makeText(pilePill, 124, 4, 31, 16, '内×1', 6, 0xff68bcff, 0);
	setVisible(missionRolesT, false);
	var missionGoal1T = makeText(pilePill, 32, 20, 122, 15, '保护己方主公', 6, 0xffe8dfc8, 0);
	var missionGoal2T = makeText(pilePill, 32, 35, 122, 15, '击败反贼内奸', 6, 0xffd2c8b0, 0);

	// Stage C1: Slim Mode Quick-Action Strip (`x=8..166, y=62..88` — 100% open space between pilePill and left flank seat!)
	//  - Slot 1: `ui.wuxie` (不无懈 toggle)
	//  - Slot 2: Context Mode Action/Status (`切将` ui.single_swap / `激活炸弹` ui.zhadan_button / `队友手牌` 2v2 / `鏖战中` / `伤害` / `后备` / `战棋金币` / `灵力`)
	var modeWuxieBtn = makeBox(stage, 8, 62, 76, 26, {
		bg: 0xd8221b14, radius: 6, borderColor: 0x88b49456, borderWidth: 1, hidden: true, zIndex: 15
	});
	var modeWuxieObj = { id: modeWuxieBtn, _vis: 0, _bg: 0xd8221b14, _bc: 0x88b49456, _bw: 1 };
	var modeWuxieT = makeText(modeWuxieBtn, 0, 5, 76, 16, '不无懈', 6, 0xffe8dcc4, 1);

	var modeCtxBtn = makeBox(stage, 88, 62, 78, 26, {
		bg: 0xd8221b14, radius: 6, borderColor: 0x88b49456, borderWidth: 1, hidden: true, zIndex: 15
	});
	var modeCtxObj = { id: modeCtxBtn, _vis: 0, _bg: 0xd8221b14, _bc: 0x88b49456, _bw: 1, action: '' };
	var modeCtxT = makeText(modeCtxBtn, 0, 5, 78, 16, '', 6, 0xfff5e6c4, 1);

	// Stage C1: 2v2 / 3v3 / Brawl Teammate Handcards Viewer Modal (`ui.versushs` / `ui.fakeme`)
	var allyHandBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x88060504, hidden: true, zIndex: 43 });
	var allyHandObj = { id: allyHandBackdrop, _vis: 0 };
	var allyHandPanel = makeBox(allyHandBackdrop, 180, 122, 600, 300, {
		bg: 0xf41a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, zIndex: 44
	});
	var allyHandTitleT = makeText(allyHandPanel, 20, 12, 560, 24, '队友手牌一览', 3, 0xfff8ecd0, 1);
	var allyPeekPlayer = null;
	makeBox(allyHandPanel, 20, 42, 560, 1, { bg: 0x77b49048, hitPass: 1 });
	var allySections = [];
	for (var asi = 0; asi < 2; asi++) {
		var asy = 52 + asi * 94;
		var asName = makeText(allyHandPanel, 24, asy, 552, 18, '', 1, 0xffffe498, 0);
		var asCards = [];
		for (var aci = 0; aci < 8; aci++) {
			var acb = makeBox(allyHandPanel, 24 + aci * 69, asy + 22, 64, 62, {
				bg: 0xeeefe3ca, radius: 5, borderColor: 0xaa8c7246, borderWidth: 1, hidden: true, hitPass: 1
			});
			var acRank = makeText(acb, 3, 2, 26, 14, '', 5, 0xff16161a, 0);
			var acSuit = makeText(acb, 30, 2, 28, 14, '', 5, 0xffc8241c, 2);
			var acName = makeText(acb, 2, 24, 60, 34, '', 5, 0xff2b1e14, 1);
			asCards.push({ id: acb, _vis: 0, rankT: acRank, suitT: acSuit, nameT: acName });
		}
		allySections.push({ nameT: asName, cards: asCards });
	}
	var allyHandCloseBtn = makeBox(allyHandPanel, 240, 250, 120, 34, { bg: 0x01000000 });
	makeImage(allyHandCloseBtn, 0, 0, 120, 34, { tex: AT('btn_bg') });
	makeText(allyHandCloseBtn, 0, 7, 120, 20, '关闭', 2, 0xfffff4d8, 1);

	function getPlayerVisibleHandCards(p, me, nn) {
		if (!p || !me || p === me || (typeof p.isDead === 'function' && p.isDead())) return [];
		var hCards = typeof p.getCards === 'function' ? p.getCards('h') : [];
		if (!hCards || !hCards.length) return [];
		try {
			if (typeof p.isUnderControl === 'function' && p.isUnderControl(true)) return hCards.slice();
			if (nn && nn.lib && nn.lib.config && nn.lib.config.mode === 'versus' && me.side !== undefined && p.side === me.side) return hCards.slice();
			var vis = [];
			for (var i = 0; i < hCards.length; i++) {
				var c = hCards[i];
				if (c && typeof c.isKnownBy === 'function' && c.isKnownBy(me)) vis.push(c);
			}
			return vis;
		} catch (e) {
			return [];
		}
	}

	function renderAllyHandSection(sec, titleTxt, cards, startIdx, get) {
		setText(sec.nameT, titleTxt);
		for (var ci2 = 0; ci2 < 8; ci2++) {
			var slot = sec.cards[ci2];
			var c = cards ? cards[startIdx + ci2] : null;
			if (c) {
				setVisible(slot, true);
				var suitSym = suitSymbol(c.suit);
				var isRed = (c.suit === 'heart' || c.suit === 'diamond');
				setText(slot.rankT, cardNumStr(c.number), isRed ? 0xffc8241c : 0xff16161a);
				setText(slot.suitT, suitSym, isRed ? 0xffc8241c : 0xff16161a);
				var cn = (get && get.translation) ? stripHtml(get.translation(c.name || '')) : (c.name || '');
				setText(slot.nameT, cn.slice(0, 4), 0xff2b1e14);
			} else {
				setVisible(slot, false);
			}
		}
	}

	function refreshAllyHandModal(nn) {
		var game = nn && nn.game, get = nn && nn.get, lib = nn && nn.lib;
		if (allyPeekPlayer && game && game.me && (!allyPeekPlayer.isDead || !allyPeekPlayer.isDead())) {
			var isFrP = (typeof game.me.isFriendOf === 'function' && game.me.isFriendOf(allyPeekPlayer)) ||
			            (allyPeekPlayer.side !== undefined && game.me.side !== undefined && allyPeekPlayer.side === game.me.side);
			setText(allyHandTitleT, isFrP ? '队友手牌一览' : '已知手牌一览');
			var visCards = getPlayerVisibleHandCards(allyPeekPlayer, game.me, nn);
			var totalH = typeof allyPeekPlayer.countCards === 'function' ? allyPeekPlayer.countCards('h') : visCards.length;
			var pTitle = translateChar(allyPeekPlayer.name || '', get, lib) + '  ·  可见 ' + visCards.length + '/' + totalH + ' 张  (体力 ' + (allyPeekPlayer.hp | 0) + '/' + (allyPeekPlayer.maxHp | 0) + ')';
			renderAllyHandSection(allySections[0], visCards.length ? pTitle : (translateChar(allyPeekPlayer.name || '', get, lib) + '  ·  暂无可见手牌'), visCards, 0, get);
			if (visCards.length > 8) {
				renderAllyHandSection(allySections[1], '第 9 - ' + Math.min(16, visCards.length) + ' 张', visCards, 8, get);
			} else {
				renderAllyHandSection(allySections[1], '', null, 0, get);
			}
			return;
		}
		setText(allyHandTitleT, '队友手牌一览');
		var allies = [];
		if (game && game.me && Array.isArray(game.players)) {
			for (var i = 0; i < game.players.length; i++) {
				var p = game.players[i];
				if (!p || p === game.me || (p.isDead && p.isDead())) continue;
				var isFr = (typeof game.me.isFriendOf === 'function' && game.me.isFriendOf(p)) ||
				           (p.side !== undefined && game.me.side !== undefined && p.side === game.me.side);
				if (isFr) allies.push(p);
			}
		}
		for (var si = 0; si < 2; si++) {
			var sec = allySections[si];
			var ap = allies[si] || null;
			if (!ap) {
				renderAllyHandSection(sec, si === 0 ? '当前暂无存活队友' : '', null, 0, get);
				continue;
			}
			var cards = (typeof ap.getCards === 'function') ? ap.getCards('h') : [];
			var secTitle = translateChar(ap.name || '', get, lib) + '  ·  手牌 ' + cards.length + ' 张  (体力 ' + (ap.hp | 0) + '/' + (ap.maxHp | 0) + ')';
			renderAllyHandSection(sec, secTitle, cards, 0, get);
		}
	}

	// Top-Right Clock & Round + Ornate Gold 三国杀 Deck Counter (lowered cleanly below clock) + Flush Top-Right Bronze `+` Button
	var clockRoundT = makeText(stage, 744, 6, 134, 18, '00:00  第1轮', 1, 0xfff0e6d0, 2);
	var deckPileBtn = makeBox(stage, 824, 32, 42, 50, { bg: 0x01000000, zIndex: 15 });
	var topDeckBgImg = makeImage(deckPileBtn, 3, 2, 36, 46, { tex: AT('cardback') });
	var topDeckNumT = makeText(deckPileBtn, 0, 18, 42, 20, '160', 2, 0xfffff4d2, 1);

	// Top-right ornate bronze `+` menu button (exact flush corner dock matching 03_battle_shousha.png!)
	var menuBtn = makeBox(stage, 884, -4, 82, 60, { bg: 0x01000000, zIndex: 31 });
	makeImage(menuBtn, 0, 0, 82, 60, { tex: AT('menu_plus') });

	// Compact `#system` quick bar with true smooth rounded corners (`radius: 12`, warm Guofeng bronze-gold!)
	var systemBarOpen = false;
	var sysBar = makeBox(stage, 176, -48, 574, 40, {
		bg: 0xee1a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, hidden: true, zIndex: 30
	});
	var sysBarObj = { id: sysBar, _vis: 0 };
	function makeSysBtn(x, w, label, icoKey) {
		var b = makeBox(sysBar, x, 4, w, 32, { bg: 0x01000000 });
		makeImage(b, 0, 0, w, 32, { tex: AT('btn_bg') });
		if (icoKey) {
			var t = makeText(b, 6, 7, w - 26, 18, label, 1, 0xfffaf2de, 1);
			makeImage(b, w - 23, 8, 16, 16, { tex: AT(icoKey) });
			return { id: b, txt: t };
		}
		var t2 = makeText(b, 0, 7, w, 18, label, 1, 0xfffaf2de, 1);
		return { id: b, txt: t2 };
	}
	var sysMenuBtn   = makeSysBtn(8,   66, '菜单').id;
	var sysCoverBtn  = makeSysBtn(80,  82, '模式封面').id;
	var sysReloadBtn = makeSysBtn(168, 64, '重来').id;
	var autoTopObj   = makeSysBtn(238, 86, '智能托管');
	var autoTopBtn   = autoTopObj.id;
	var autoTopTxt   = autoTopObj.txt;
	var inspectBtn   = makeSysBtn(330, 76, '详情', 'ico_triangle').id;
	var logBtn       = makeSysBtn(412, 68, '战报').id;
	var pileSysBtn   = makeSysBtn(486, 80, '记牌器').id;

	function setSystemBarOpen(open) {
		systemBarOpen = !!open;
		if (systemBarOpen) {
			setVisible(sysBarObj, true);
			B.setF32(sysBar, P.INSET_T, 6);
		} else {
			B.setF32(sysBar, P.INSET_T, -48);
			setVisible(sysBarObj, false);
		}
	}

	// ============================================================================
	// 3. Exact 2..8-Player Shousha Arch Seats (Static Rects + Zero-Dirty-Churn Layout!)
	// ============================================================================
	var SHOUSHA_ME_RECT = { x: 16, y: 362, w: 118, h: 166 };
	var SHOUSHA_OPP_RECTS = [
		null,
		[{ x: 422, y: 12, w: 116, h: 160 }],
		[{ x: 616, y: 16, w: 116, h: 160 }, { x: 228, y: 16, w: 116, h: 160 }],
		[{ x: 826, y: 96, w: 118, h: 166 }, { x: 422, y: 10, w: 116, h: 160 }, { x: 16, y: 96, w: 118, h: 166 }],
		[{ x: 826, y: 96, w: 118, h: 166 }, { x: 570, y: 12, w: 114, h: 158 }, { x: 274, y: 12, w: 114, h: 158 }, { x: 16, y: 96, w: 118, h: 166 }],
		[{ x: 826, y: 96, w: 118, h: 166 }, { x: 598, y: 12, w: 114, h: 158 }, { x: 422, y: 6, w: 114, h: 158 }, { x: 246, y: 12, w: 114, h: 158 }, { x: 16, y: 96, w: 118, h: 166 }],
		[{ x: 826, y: 96, w: 118, h: 166 }, { x: 642, y: 12, w: 112, h: 156 }, { x: 522, y: 6, w: 112, h: 156 }, { x: 402, y: 6, w: 112, h: 156 }, { x: 282, y: 12, w: 112, h: 156 }, { x: 16, y: 96, w: 118, h: 166 }],
		// Iconic 8-player Shousha arch (cleanly spaced below top-right deck pile & AI tag!)
		[
			{ x: 826, y: 96, w: 118, h: 166 },
			{ x: 656, y: 14, w: 113, h: 158 },
			{ x: 535, y: 7,  w: 113, h: 158 },
			{ x: 414, y: 5,  w: 113, h: 158 },
			{ x: 293, y: 7,  w: 113, h: 158 },
			{ x: 172, y: 14, w: 113, h: 158 },
			{ x: 16,  y: 96, w: 118, h: 166 }
		]
	];
	function getShoushaPlayerRect(idx, total) {
		if (idx === 0) return SHOUSHA_ME_RECT;
		var others = Math.max(1, Math.min(7, (total | 0) - 1));
		var tbl = SHOUSHA_OPP_RECTS[others];
		return tbl[Math.min(tbl.length - 1, Math.max(0, idx - 1))];
	}

	function createShoushaSeatNode(zBase, isMe) {
		var w = 118, h = 166;
		var wrap = makeBox(stage, 0, 0, w, h, { bg: 0x01000000, hidden: !isMe, zIndex: zBase });
		// 1. Feathered drop shadow + symmetrical outer glow behind card (drawn slightly expanded via negative inset)
		var shadowImg = makeImage(wrap, -6, -4, w + 13, h + 13, { tex: AT('card_shadow') });
		var glowImg   = makeImage(wrap, -10, -10, w + 20, h + 20, { hidden: true, tex: AT('glow_blue') });
		// 2. Portrait inset inside `camp_*.png` transparent window (x: 18.1%, y: 1.5%, w: 80.1%, h: 97%)
		var campW = Math.round(w * 0.181);
		var avX = campW - 1, avY = 2, avW = w - campW - 2, avH = h - 5;
		var portImg  = makeImage(wrap, avX, avY, avW, avH, { hidden: true });
		var port1Img = makeImage(wrap, avX, avY, Math.floor(avW * 0.5) - 1, avH, { hidden: true });
		var port2Img = makeImage(wrap, avX + Math.floor(avW * 0.5) + 1, avY, Math.ceil(avW * 0.5) - 1, avH, { hidden: true });
		var splitLine = makeBox(wrap, avX + Math.floor(avW * 0.5), avY, 1, avH, { bg: 0xee0e0a08, hidden: true, hitPass: 1 });
		var splitLineObj = { id: splitLine, _vis: 0 };
		// Compact `暗` overlay tags on own unrevealed Guozhan primary/deputy general halves
		var un0Box = makeBox(wrap, avX + 3, 5, 18, 16, { bg: 0xd8181410, radius: 4, borderColor: 0xd8d8b262, borderWidth: 1, hidden: true, hitPass: 1 });
		makeText(un0Box, 0, 1, 18, 14, '暗', 6, 0xfff8e2a4, 1);
		var unseenTag0 = { id: un0Box, _vis: 0, _x: avX + 3, _y: 5 };
		var un1Box = makeBox(wrap, avX + Math.floor(avW * 0.5) + 4, 5, 18, 16, { bg: 0xd8181410, radius: 4, borderColor: 0xd8d8b262, borderWidth: 1, hidden: true, hitPass: 1 });
		makeText(un1Box, 0, 1, 18, 14, '暗', 6, 0xfff8e2a4, 1);
		var unseenTag1 = { id: un1Box, _vis: 0, _x: avX + Math.floor(avW * 0.5) + 4, _y: 5 };
		// 3. Carved cloud-pattern faction frame (`camp_shu/wei/wu/qun/shen/jin/empty`) ON TOP!
		var frameImg = makeImage(wrap, 0, 0, w, h, { tex: AT('camp_empty') });
		// 4. Vertical general name inside left carved strip (below faction seal)
		var nameT = makeText(wrap, 2, 21, 18, 86, '', 6, 0xfff8f4e8, 1);
		// 5. Stacked 3D jade HP magatamas inside left carved strip (strictly ABOVE hand-count shield `hcBox`, never occluded!)
		var hpImgs = [];
		for (var hi = 0; hi < 5; hi++) {
			hpImgs.push(makeImage(wrap, 4, h - 34 - hi * 12, 12, 12, { hidden: true, tex: AT('hp_high') }));
		}
		var hpNumT = makeText(wrap, 1, h - 68, 20, 40, '', 6, 0xff9cf5a4, 1);
		var hpNumObj = { id: hpNumT.id, _vis: 0, _x: 1, _y: h - 68, t: hpNumT };
		setVisible(hpNumObj, false);
		var shieldImg = makeImage(wrap, 3, h - 102, 14, 14, { hidden: true, tex: AT('hujia_shield') });
		var shieldT = makeText(wrap, 3, h - 101, 14, 13, '', 6, 0xffffffff, 1);
		var shieldTObj = { id: shieldT.id, _vis: 0, _x: 3, _y: h - 101, t: shieldT };
		setVisible(shieldTObj, false);
		// 6. Silver hand-count shield at bottom-left (`card_count.png`, sits cleanly below `hpImgs[0]` with 2px gap!)
		var hcBox = makeBox(wrap, -5, h - 20, 22, 22, { bg: 0x00000000, hitPass: 1 });
		var hcBoxObj = { id: hcBox, _vis: 1, _x: -5, _y: h - 20 };
		makeImage(hcBox, 0, 0, 22, 22, { tex: AT('card_count') });
		var handT = makeText(hcBox, 0, 4, 22, 15, '0', 6, 0xffffffff, 1);
		// 7. Circular identity seal at top-right (interactive for Identity Guesser on opponents!)
		var idBox = makeBox(wrap, w - 24, -2, 26, 26, { bg: 0x01000000 });
		var idBoxObj = { id: idBox, _vis: 1, _x: w - 24, _y: -2 };
		var idImg = makeImage(idBox, 0, 0, 26, 26, { tex: AT('id_unknown') });
		// 8. Status overlays aligned cleanly to portrait window (strictly excluding left HP magatama strip!)
		var flipImg  = makeImage(wrap, avX, avY, avW, avH, { hidden: true, tex: AT('turn_over_mask') });
		var chainImg = makeImage(wrap, avX, Math.round(h * 0.42), avW + 2, 22, { hidden: true, tex: AT('tie_suo') });
		var deadImg  = makeImage(wrap, avX + Math.round((avW - 64) * 0.5), Math.round((h - 110) * 0.5), 64, 110, { hidden: true, tex: AT('dead_enemy') });
		// 9. Judge icons (乐 / 兵 / 闪电) + 5 crisp stroke-free Ten-Year `ui/equip_bar.png` strips (interactive on `meSeat`!) + 3 hexagonal `ui/player_mark.png` crests
		var judgeImgs = [];
		for (var ji = 0; ji < 3; ji++) {
			judgeImgs.push(makeImage(wrap, avX + 4 + ji * 22, 4, 20, 20, { hidden: true, tex: AT('lebu') }));
		}
		var equipBars = [];
		for (var ebi = 0; ebi < 5; ebi++) {
			var eby = h - 18 - ebi * 16;
			var ebb = makeBox(wrap, avX + 1, eby, avW - 2, 15, {
				bg: 0x01000000, borderColor: 0xcc6b4430, borderWidth: 1, hidden: true, hitPass: isMe ? 0 : 1, clip: 1
			});
			var ebImg = makeImage(ebb, 0, 0, avW - 2, 15, { tex: AT('equip_bar') });
			var ebAcc = makeBox(ebb, 0, 0, 3, 15, { bg: 0x00000000, hitPass: 1 });
			// Font slot 5 (13px, stroke=0) renders razor-crisp dark/crimson ink on light ivory parchment with ZERO black halo!
			var ebT = makeText(ebb, 4, 0, avW - 5, 15, '', 5, 0xff16100c, 0);
			equipBars.push({
				id: ebb, _vis: 0, _x: avX + 1, _y: eby, _w: avW - 2, _h: 15,
				_bg: 0x01000000, _bc: 0xcc6b4430, _bw: 1,
				img: ebImg, acc: { id: ebAcc, _bg: 0x00000000 }, t: ebT, cardObj: null
			});
		}
		var markBadges = [];
		for (var mbi = 0; mbi < 3; mbi++) {
			var mby = 26 + mbi * 21;
			var mbb = makeBox(wrap, w - 48, mby, 48, 20, { bg: 0x00000000, hidden: true, hitPass: 1 });
			var mbImg = makeImage(mbb, 0, 0, 48, 20, { tex: AT('player_mark') });
			// Font slot 5 (13px, stroke=0) pure cream on dark bronze keeps mark labels crisp and un-smudged!
			var mbT = makeText(mbb, 3, 2, 42, 16, '', 5, 0xfffff6dc, 1);
			markBadges.push({ id: mbb, _vis: 0, _x: w - 48, _y: mby, _w: 48, _h: 20, img: mbImg, t: mbT });
		}
		// 9b. Authentic Ten-Year hexagonal bronze `player_mark.png` hand-peek badge `[👁 N]` flush under `idBox` (exact match to original UI, proper seat z-order, clickable!)
		var peekBox = makeBox(wrap, w - 48, 26, 48, 20, { bg: 0x01000000, hidden: true, hitPass: isMe ? 1 : 0 });
		var peekBgImg = makeImage(peekBox, 0, 0, 48, 20, { tex: AT('player_mark') });
		var peekImg = makeImage(peekBox, 9, 4, 18, 12, { hidden: true });
		var peekT = makeText(peekBox, 27, 3, 15, 14, '', 5, 0xfffff6dc, 1);
		var peekBoxObj = { id: peekBox, _vis: 0, _x: w - 48, _y: 26, bgImg: peekBgImg, img: peekImg, t: peekT };
		// 10. Sleek feathered silk skill activation ribbon centered strictly over portrait window (excluding left HP bar!)
		var skPopBox = makeBox(wrap, avX, Math.round(h * 0.50 - 13), avW, 26, { bg: 0x00000000, hidden: true, hitPass: 1 });
		var skPopImg = makeImage(skPopBox, 0, 0, avW, 26, { tex: AT('used_info_bg') });
		var skPopTopL = makeBox(skPopBox, 4, 1, Math.floor((avW - 8) * 0.5), 1, { gradFrom: 0x00f6cc68, gradTo: 0xebf6cc68, gradDir: 3, hitPass: 1 });
		var skPopTopR = makeBox(skPopBox, 4 + Math.floor((avW - 8) * 0.5), 1, Math.ceil((avW - 8) * 0.5), 1, { gradFrom: 0xebf6cc68, gradTo: 0x00f6cc68, gradDir: 3, hitPass: 1 });
		var skPopBotL = makeBox(skPopBox, 4, 24, Math.floor((avW - 8) * 0.5), 1, { gradFrom: 0x00f6cc68, gradTo: 0xebf6cc68, gradDir: 3, hitPass: 1 });
		var skPopBotR = makeBox(skPopBox, 4 + Math.floor((avW - 8) * 0.5), 24, Math.ceil((avW - 8) * 0.5), 1, { gradFrom: 0xebf6cc68, gradTo: 0x00f6cc68, gradDir: 3, hitPass: 1 });
		var skPopT = makeText(skPopBox, 0, 4, avW, 18, '', 2, 0xfffff2b2, 1);
		var skPopObj = {
			id: skPopBox, _vis: 0, _x: avX, _y: Math.round(h * 0.43), _w: avW, _h: 26,
			img: skPopImg, topL: { id: skPopTopL, _x: 4, _y: 1, _w: Math.floor((avW - 8) * 0.5), _h: 1 },
			topR: { id: skPopTopR, _x: 4 + Math.floor((avW - 8) * 0.5), _y: 1, _w: Math.ceil((avW - 8) * 0.5), _h: 1 },
			botL: { id: skPopBotL, _x: 4, _y: 24, _w: Math.floor((avW - 8) * 0.5), _h: 1 },
			botR: { id: skPopBotR, _x: 4 + Math.floor((avW - 8) * 0.5), _y: 24, _w: Math.ceil((avW - 8) * 0.5), _h: 1 },
			t: skPopT, until: 0
		};
		// 11. Chinese seat numeral (`一..八`) directly beneath seat
		var seatNumT = makeText(stage, 0, 0, 28, 16, '', 6, 0xffd8ccb0, 1);
		var seatNumObj = { id: seatNumT.id, _vis: 0, _x: 0, _y: 0, t: seatNumT };
		setVisible(seatNumObj, false);

		return {
			id: wrap, _vis: isMe ? 1 : 0, _x: 0, _y: 0, _w: w, _h: h, _baseX: 0, _baseY: 0, _layoutSig: '',
			shadowImg: shadowImg, glowImg: glowImg,
			portImg: portImg, port1Img: port1Img, port2Img: port2Img, splitLineObj: splitLineObj,
			unseenTag0: unseenTag0, unseenTag1: unseenTag1,
			frameImg: frameImg, nameT: nameT,
			hpImgs: hpImgs, hpNumObj: hpNumObj, shieldImg: shieldImg, shieldTObj: shieldTObj,
			hcBoxObj: hcBoxObj, handT: handT,
			idBox: idBox, idBoxObj: idBoxObj, idImg: idImg,
			peekBox: peekBox, peekBoxObj: peekBoxObj,
			flipImg: flipImg, chainImg: chainImg, deadImg: deadImg,
			judgeImgs: judgeImgs, equipBars: equipBars, markBadges: markBadges,
			skPopObj: skPopObj, seatNumObj: seatNumObj,
			player: null, seatIdx: -1, _wasLinked: false, _linkedPlayer: null
		};
	}

	function layoutShoushaSeatGeometry(s, r, sig) {
		if (sig && s._layoutSig === sig) return;
		s._layoutSig = sig || '';
		s._baseX = r.x; s._baseY = r.y;
		setRect(s, r.x, r.y, r.w, r.h);
		var w = r.w, h = r.h;
		var campW = Math.round(w * 0.181);
		var avX = campW - 1, avY = 2, avW = w - campW - 2, avH = h - 5;
		setRect(s.shadowImg, -6, -4, w + 13, h + 13);
		setRect(s.glowImg, -10, -10, w + 20, h + 20);
		setRect(s.portImg, avX, avY, avW, avH);
		setRect(s.port1Img, avX, avY, Math.floor(avW * 0.5) - 1, avH);
		setRect(s.port2Img, avX + Math.floor(avW * 0.5) + 1, avY, Math.ceil(avW * 0.5) - 1, avH);
		setPos(s.unseenTag0, avX + 3, 5);
		setPos(s.unseenTag1, avX + Math.floor(avW * 0.5) + 4, 5);
		setRect(s.frameImg, 0, 0, w, h);
		setRect(s.flipImg, avX, avY, avW, avH);
		setRect(s.chainImg, avX, Math.round(h * 0.42), avW + 2, 22);
		// Center death seal cleanly inside portrait window
		setRect(s.deadImg, avX + Math.round((avW - 64) * 0.5), Math.round((h - 110) * 0.5), 64, 110);
		var hpX = Math.max(2, Math.round((campW - 12) * 0.5));
		for (var hi = 0; hi < 5; hi++) {
			setPos(s.hpImgs[hi], hpX, h - 34 - hi * 12);
		}
		setPos(s.hpNumObj, 1, h - 68);
		setPos(s.shieldImg, Math.max(2, hpX - 1), h - 98);
		setPos(s.shieldTObj, Math.max(2, hpX - 1), h - 97);
		// Keep all 5 equip bars, 3 hexagonal mark crests, and silk skill ribbon strictly aligned inside seat card!
		for (var ebi = 0; ebi < 5; ebi++) {
			var eb = s.equipBars[ebi];
			var eby = h - 18 - ebi * 16;
			setRect(eb, avX + 1, eby, avW - 2, 15);
			setRect(eb.img, 0, 0, avW - 2, 15);
			setRect(eb.t, 4, 0, avW - 5, 15);
		}
		for (var mbi = 0; mbi < 3; mbi++) {
			setPos(s.markBadges[mbi], w - 48, 26 + mbi * 21);
		}
		var sky = Math.round(h * 0.50 - 13), hwL = Math.floor((avW - 8) * 0.5), hwR = Math.ceil((avW - 8) * 0.5);
		setRect(s.skPopObj, avX, sky, avW, 26);
		setRect(s.skPopObj.img, 0, 0, avW, 26);
		setRect(s.skPopObj.topL, 4, 1, hwL, 1);
		setRect(s.skPopObj.topR, 4 + hwL, 1, hwR, 1);
		setRect(s.skPopObj.botL, 4, 24, hwL, 1);
		setRect(s.skPopObj.botR, 4 + hwL, 24, hwR, 1);
		setRect(s.skPopObj.t, 0, 4, avW, 18);
		setPos(s.hcBoxObj, -5, h - 20);
		setPos(s.idBoxObj, w - 24, -2);
		setPos(s.peekBoxObj, w - 48, 26);
		setPos(s.seatNumObj, Math.round(r.x + w * 0.5 - 14), Math.round(r.y + h + 1));
	}

	var MAX_OPP_SEATS = 7;
	var seatPool = [];
	var hitToSeatIdx = Object.create(null);
	var hitToSeatIdIdx = Object.create(null);
	var hitToSeatPeekIdx = Object.create(null);
	for (var si = 0; si < MAX_OPP_SEATS; si++) {
		var sn = createShoushaSeatNode(10, false);
		sn.seatIdx = si;
		seatPool.push(sn);
		hitToSeatIdx[sn.id] = si;
		hitToSeatIdIdx[sn.idBox] = si;
		hitToSeatPeekIdx[sn.peekBox] = si;
	}
	var meSeat = createShoushaSeatNode(12, true);
	layoutShoushaSeatGeometry(meSeat, getShoushaPlayerRect(0, 8), 'me:8');
	var meCardBox = meSeat.id;

	// Me-side skill plaques (`x=136..204`, 4px clear of `handPrevBtn` at `x=208`!) — 7 slots so Guozhan dual-general + 亮将/标记/合纵/重铸 never truncate!
	var MAX_SKILLS = 7;
	var meSkillPool = [];
	var hitToSkillIdx = Object.create(null);
	for (var ski = 0; ski < MAX_SKILLS; ski++) {
		var sb = makeBox(stage, 136, 336 + ski * 24, 68, 22, { bg: 0x01000000, radius: 4, borderColor: 0x00000000, borderWidth: 0, hidden: true, zIndex: 14, clip: 1 });
		var sbImg = makeImage(sb, 0, 0, 68, 22, { tex: AT('skill_btn') });
		var sbGlow = makeImage(sb, -4, -3, 76, 28, { hidden: true, tex: AT('glow_gold_btn') });
		var sbT = makeText(sb, 2, 3, 64, 16, '', 1, 0xffffffff, 1);
		meSkillPool.push({ id: sb, _vis: 0, _bc: 0x00000000, _bw: 0, img: sbImg, glow: sbGlow, t: sbT, ctrlNode: null, isActive: false });
		hitToSkillIdx[sb] = ski;
	}
	// Hand count / hand limit indicator (`5/4` + card icon, exact match to 03_battle_shousha.png!)
	var meHandLimBox = makeBox(stage, 138, 504, 82, 24, { bg: 0x00000000, zIndex: 13, hitPass: 1 });
	var meHandLimT = makeText(meHandLimBox, 0, 3, 46, 18, '4/4', 2, 0xfff0d8a0, 2);
	makeImage(meHandLimBox, 50, 2, 24, 21, { tex: AT('empty_hand_ico') });

	// Me equipment is rendered directly on `meSeat.equipBars` (bottom-left general card) — NEVER floating right of hand cards!
	var MAX_EQUIPS = 5;
	var equipPool = meSeat.equipBars;
	var hitToEquipIdx = Object.create(null);
	for (var ei = 0; ei < MAX_EQUIPS; ei++) {
		hitToEquipIdx[equipPool[ei].id] = ei;
	}

	// ============================================================================
	// 4. Bottom-Right Phase Ribbon + Carved Bronze Side Buttons (`牌序` / `记录` / Flush Corner `托管`)
	// ============================================================================
	var phaseRibbonImg = makeImage(stage, 892, 344, 68, 28, { hidden: true, zIndex: 15, tex: AT('phase_use') });
	var sortHandBtn = makeBox(stage, 896, 376, 60, 46, { bg: 0x01000000, zIndex: 15 });
	makeImage(sortHandBtn, 0, 0, 60, 46, { tex: AT('btn_bg') });
	var sortHandT = makeText(sortHandBtn, 0, 14, 60, 18, '牌序', 2, 0xffe4d8bc, 1);

	var logSideBtn = makeBox(stage, 896, 429, 60, 46, { bg: 0x01000000, zIndex: 15 });
	makeImage(logSideBtn, 0, 0, 60, 46, { tex: AT('btn_bg') });
	makeText(logSideBtn, 0, 14, 60, 18, '记录', 2, 0xffe4d8bc, 1);

	var autoSideBtn = makeBox(stage, 882, 484, 82, 62, { bg: 0x01000000, zIndex: 15 });
	var autoSideImg = makeImage(autoSideBtn, 0, 0, 82, 62, { tex: AT('btn_auto_off') });

	// ============================================================================
	// 5. Center Prompt Bar + Golden Countdown + Ornate Controls + Hand Cards + Resolving Cards
	// ============================================================================
	var promptBar = makeBox(stage, 216, 322, 528, 24, { bg: 0x00000000, hidden: true, zIndex: 15, hitPass: 1 });
	makeImage(promptBar, 0, 0, 528, 24, { tex: AT('prompt_bar') });
	makeImage(promptBar, 4, 0, 24, 24, { tex: AT('clock_face') });
	var topPromptTxt = makeText(promptBar, 28, 3, 472, 18, '', 1, 0xfffaf0d8, 1);
	var promptBarObj = { id: promptBar, _vis: 0 };

	// 15s countdown bar rendered directly in emitFxOverlay (0 Taffy relayouts per frame!)
	var timerBarVisible = false;

	// Ornate Action Controls (`确定` = btn_primary, `结束/取消` = btn_side, up to 8 controls; zIndex 21 sits bright ABOVE dlgBackdrop 19!)
	var MAX_CONTROLS = 8;
	var ctrlPool = [];
	var hitToCtrlIdx = Object.create(null);
	for (var ci = 0; ci < MAX_CONTROLS; ci++) {
		var cb = makeBox(stage, 350, 360, 110, 38, { bg: 0x01000000, hidden: true, zIndex: 21 });
		var cImg = makeImage(cb, 0, 0, 110, 38, { tex: AT('btn_side') });
		var cT = makeText(cb, 0, 8, 110, 22, '', 3, 0xfff8f0dc, 1);
		ctrlPool.push({ id: cb, _vis: 0, _x: 350, _y: 360, _w: 110, _h: 38, img: cImg, t: cT, node: null, kind: '' });
		hitToCtrlIdx[cb] = ci;
	}

	// Up to 5 center arena resolving/discard cards (`76x106` Ten-Year ink-wash cards with smooth flight & provenance pill!)
	// NOTE: `card_select` 9-slice rim (`-4,-4,w+8,h+8`) is placed ON TOP of card art matching backup nn_ui_shousha.c!
	var discardPool = [];
	for (var di = 0; di < 5; di++) {
		var dx = 280 + di * 82;
		var dc = makeBox(stage, dx, 198, 76, 106, { bg: 0x00000000, hidden: true, zIndex: 14, hitPass: 1 });
		var dcSh   = makeImage(dc, -6, -4, 88, 118, { tex: AT('card_shadow') });
		var dcArt  = makeImage(dc, 0, 0, 76, 106, { hidden: true });
		var dcNum  = makeText(dc, 3, 3, 18, 15, '', 5, 0xff16161a, 1);
		var dcSuit = makeText(dc, 3, 16, 18, 15, '', 5, 0xffc8241c, 1);
		var dcName = makeText(dc, 22, 10, 48, 86, '', 7, 0xff3b2b20, 1);
		var dcProvBox = makeBox(dc, -2, 87, 80, 18, { bg: 0x00000000, hidden: true, hitPass: 1 });
		makeImage(dcProvBox, 0, 0, 80, 18, { tex: AT('used_info_bg') });
		var dcProvT = makeText(dcProvBox, 2, 1, 76, 16, '', 6, 0xfffff2cc, 1);
		var dcProvObj = { id: dcProvBox, _vis: 0, t: dcProvT };
		var dcGlow = makeImage(dc, -4, -4, 84, 114, { hidden: true, tex: AT('card_select') });
		discardPool.push({
			id: dc, _vis: 0, _x: dx, _y: 198, _curX: dx, _curY: 198, _cardRef: null, _scale: 1.0,
			sh: dcSh, glow: dcGlow, artImg: dcArt, numT: dcNum, suitT: dcSuit, nameT: dcName, provObj: dcProvObj
		});
	}

	// 12-Slot Sliding Hand Card Row (`x=228..710, y=420`, `80x114` Ten-Year cards!)
	// Exact original Pass 9F (`nn_ui_shousha.c:8290-8320`): 9-slice `card_select` drawn ON TOP tightly at (-4,-4,88,122)!
	var MAX_HAND = 12;
	var handPool = [];
	var hitToHandIdx = Object.create(null);
	for (var hi2 = 0; hi2 < MAX_HAND; hi2++) {
		var hx = 228 + hi2 * 40;
		var hc = makeBox(stage, hx, 420, 80, 114, { bg: 0x01000000, hidden: true, zIndex: 14 });
		var hSh   = makeImage(hc, -6, -4, 92, 126, { tex: AT('card_shadow') });
		var hArt  = makeImage(hc, 0, 0, 80, 114, { hidden: true });
		var hDim  = makeBox(hc, 0, 0, 80, 114, { bg: 0x62000000, radius: 5, hidden: true, hitPass: 1 });
		var hDimObj = { id: hDim, _vis: 0 };
		var hNum  = makeText(hc, 3, 3, 18, 15, '', 5, 0xff16161a, 1);
		var hSuit = makeText(hc, 3, 17, 18, 15, '', 5, 0xffc8241c, 1);
		var hName = makeText(hc, 22, 10, 52, 90, '', 7, 0xff3b2b20, 1);
		var hTag  = makeText(hc, 4, 94, 72, 16, '', 6, 0xffe8f4ff, 1);
		var hFoc  = makeBox(hc, -2, -2, 84, 118, { bg: 0x00000000, radius: 6, borderColor: 0xd86ec8ff, borderWidth: 2, hidden: true, hitPass: 1 });
		var hFocObj = { id: hFoc, _vis: 0 };
		var hGlow = makeImage(hc, -4, -4, 88, 122, { hidden: true, tex: AT('card_select') });
		handPool.push({
			id: hc, _vis: 0, _x: hx, _y: 420, _z: 14,
			sh: hSh, focObj: hFocObj, glow: hGlow, artImg: hArt, dimObj: hDimObj,
			numT: hNum, suitT: hSuit, nameT: hName, tagT: hTag,
			cardObj: null, selected: false, selectable: false, focused: false
		});
		hitToHandIdx[hc] = hi2;
	}
	var handPrevBtn = makeBox(stage, 208, 444, 18, 52, { bg: 0x01000000, hidden: true, zIndex: 17 });
	makeImage(handPrevBtn, 0, 0, 18, 52, { tex: AT('btn_bg') });
	makeText(handPrevBtn, 0, 16, 18, 18, '<', 2, 0xffffe8b0, 1);
	var handPrevObj = { id: handPrevBtn, _vis: 0 };
	var handNextBtn = makeBox(stage, 712, 432, 18, 48, { bg: 0x01000000, hidden: true, zIndex: 17 });
	makeImage(handNextBtn, 0, 0, 18, 48, { tex: AT('btn_bg') });
	makeText(handNextBtn, 0, 14, 18, 18, '>', 2, 0xffffe8b0, 1);
	var handNextObj = { id: handNextBtn, _vis: 0 };
	var handRangeBox = makeBox(stage, 622, 398, 86, 18, { bg: 0xcc1a1410, radius: 4, borderColor: 0x99b09058, borderWidth: 1, hidden: true, zIndex: 17, hitPass: 1 });
	var handRangeT = makeText(handRangeBox, 0, 1, 86, 16, '', 6, 0xfff5e0b0, 1);
	var handRangeObj = { id: handRangeBox, _vis: 0 };

	// Refined Top-Right Clickable Auto-AI Badge (`AI托管`, sleek warm obsidian-bronze Guofeng HUD pill!)
	var autoBannerBox = makeBox(stage, 876, 58, 80, 24, {
		bg: 0xe41d1711, radius: 6, borderColor: 0xcccca256, borderWidth: 1, hidden: true, zIndex: 20
	});
	makeBox(autoBannerBox, 6, 9, 6, 6, { bg: 0xff5ce07e, radius: 3, hitPass: 1 });
	makeImage(autoBannerBox, 15, 5, 14, 14, { tex: AT('ico_square') });
	makeText(autoBannerBox, 31, 4, 45, 16, 'AI托管', 6, 0xffffecc2, 1);
	var autoBannerObj = { id: autoBannerBox, _vis: 0 };

	// Authentic Feathered Shousha Hero-Bust Skill Cut-In Sash (positioned strictly below top seats y<=172!)
	var skillBannerBox = makeBox(stage, 250, 180, 460, 66, { bg: 0x00000000, hidden: true, zIndex: 29, hitPass: 1 });
	var sbCrestImg  = makeImage(skillBannerBox, 100, -24, 260, 114, { hidden: true, tex: AT('bg_xianding_qun') });
	var sbSashImg   = makeImage(skillBannerBox, 0, 0, 460, 66, { tex: AT('vfx_skill_banner') });
	// Soft double-sided feathered kingdom mist (true horizontal GradDir::ToRight = 3!)
	var sbMistL = makeBox(skillBannerBox, 56, 5, 174, 56, { gradFrom: 0x0096241c, gradTo: 0x4896241c, gradDir: 3, hitPass: 1 });
	var sbMistR = makeBox(skillBannerBox, 230, 5, 174, 56, { gradFrom: 0x4896241c, gradTo: 0x0096241c, gradDir: 3, hitPass: 1 });
	var sbPortFrame = makeBox(skillBannerBox, 76, 8, 50, 50, { bg: 0xee0a080c, radius: 6, borderColor: 0xccf4ce76, borderWidth: 1.5, hitPass: 1, clip: 1 });
	var sbPortImg   = makeImage(sbPortFrame, 1, 1, 48, 48, { hidden: true, radius: 5 });
	var sbTitleT    = makeText(skillBannerBox, 134, 8, 212, 26, '', 4, 0xfffff4b8, 1);
	var sbSubT      = makeText(skillBannerBox, 134, 39, 212, 18, '', 1, 0xffeae0c8, 1);
	var sbLimBox    = makeBox(skillBannerBox, 348, 22, 48, 22, { bg: 0x00000000, hidden: true, hitPass: 1 });
	makeImage(sbLimBox, 0, 0, 48, 22, { tex: AT('tag_crimson') });
	var sbLimT      = makeText(sbLimBox, 0, 3, 48, 16, '限定', 6, 0xfffff4d8, 1);
	var sbLimObj    = { id: sbLimBox, _vis: 0, t: sbLimT };
	var skillBannerObj = { id: skillBannerBox, _vis: 0, _x: 250, _y: 180, until: 0 };

	// Sleek Non-Blocking Android Shousha Turn-Start Sweep ("回合开始", `nn_ui_shousha.c:5958-5979`)
	var turnStartBox = makeBox(stage, 160, 216, 640, 50, { bg: 0x00000000, hidden: true, zIndex: 27, hitPass: 1 });
	makeBox(turnStartBox, 0, 0, 320, 50, { gradFrom: 0x000e0a06, gradTo: 0xb80e0a06, gradDir: 3, hitPass: 1 });
	makeBox(turnStartBox, 320, 0, 320, 50, { gradFrom: 0xb80e0a06, gradTo: 0x000e0a06, gradDir: 3, hitPass: 1 });
	makeBox(turnStartBox, 50, 0, 270, 2, { gradFrom: 0x00f8ce6c, gradTo: 0xe6f8ce6c, gradDir: 3, hitPass: 1 });
	makeBox(turnStartBox, 320, 0, 270, 2, { gradFrom: 0xe6f8ce6c, gradTo: 0x00f8ce6c, gradDir: 3, hitPass: 1 });
	makeBox(turnStartBox, 50, 48, 270, 2, { gradFrom: 0x00f8ce6c, gradTo: 0xe6f8ce6c, gradDir: 3, hitPass: 1 });
	makeBox(turnStartBox, 320, 48, 270, 2, { gradFrom: 0xe6f8ce6c, gradTo: 0x00f8ce6c, gradDir: 3, hitPass: 1 });
	var turnStartT = makeText(turnStartBox, 0, 10, 640, 30, '回合开始', 4, 0xfffff2b0, 1);
	var turnStartObj = { id: turnStartBox, _vis: 0, until: 0, t: turnStartT };
	var prevIsMyTurn = false;
	var _matchStartFxPlayed = false;

	// Directional Guofeng Speech Bubble (true 4-way vector pointer tail in emitFxOverlay + speaker name header!)
	var CHAT_BUBBLE_W = 204, CHAT_BUBBLE_H = 48;
	var chatBubbleBox = makeBox(stage, 8, 304, CHAT_BUBBLE_W, CHAT_BUBBLE_H, {
		bg: 0xf21c1610, radius: 8, borderColor: 0xdccaa058, borderWidth: 1, hidden: true, zIndex: 30, hitPass: 1, clip: 1
	});
	var chatBubbleDot = makeBox(chatBubbleBox, 10, 9, 6, 6, { bg: 0xffffdf88, radius: 3, hitPass: 1 });
	var chatBubbleDotObj = { id: chatBubbleDot, _bg: 0xffffdf88, _bc: 0x00000000, _bw: 0 };
	var chatBubbleNameT = makeText(chatBubbleBox, 20, 4, CHAT_BUBBLE_W - 28, 16, '', 6, 0xffffdf88, 0);
	var chatBubbleT = makeText(chatBubbleBox, 10, 23, CHAT_BUBBLE_W - 20, 18, '', 6, 0xfff8eed6, 0);
	var chatBubbleObj = {
		id: chatBubbleBox, _vis: 0, _x: 8, _y: 304, _w: CHAT_BUBBLE_W, _h: CHAT_BUBBLE_H,
		dir: 'down', tipX: 75, tipY: 352, until: 0
	};

	// Weightless Feathered Ink-Mist HP Delta Callout (symmetrical GradDir::ToRight=3 mist + crisp 16x16 magatama + bold 18px numeral + delicate circular element seal!)
	var CALLOUT_CAP = 6;
	var calloutPool = [];
	for (var cli = 0; cli < CALLOUT_CAP; cli++) {
		var clb = makeBox(stage, 0, 0, 104, 28, { bg: 0x00000000, hidden: true, zIndex: 32, hitPass: 1 });
		var clMistL = makeBox(clb, 0, 3, 52, 22, { gradFrom: 0x000c0806, gradTo: 0xb4100a08, gradDir: 3, hitPass: 1 });
		var clMistR = makeBox(clb, 52, 3, 52, 22, { gradFrom: 0xb4100a08, gradTo: 0x000c0806, gradDir: 3, hitPass: 1 });
		var clLineL = makeBox(clb, 10, 24, 42, 1, { gradFrom: 0x00ff6e5e, gradTo: 0xccff6e5e, gradDir: 3, hitPass: 1 });
		var clLineR = makeBox(clb, 52, 24, 42, 1, { gradFrom: 0xccff6e5e, gradTo: 0x00ff6e5e, gradDir: 3, hitPass: 1 });
		var clIco = makeImage(clb, 24, 6, 16, 16, { tex: AT('hp_low') });
		var clt = makeText(clb, 42, 3, 28, 22, '', 3, 0xffff5848, 0);
		var clTagBox = makeBox(clb, 66, 5, 18, 18, { bg: 0xd46a1e0a, radius: 9, borderColor: 0xccff9e44, borderWidth: 1, hidden: true, hitPass: 1 });
		var clTag = makeText(clTagBox, 0, 1, 18, 16, '', 6, 0xffffe8b0, 1);
		calloutPool.push({
			id: clb, _vis: 0, _x: 0, _y: 0, _w: 104, _h: 28,
			mistL: clMistL, mistR: clMistR, lineL: clLineL, lineR: clLineR,
			ico: clIco, t: clt,
			tagBox: { id: clTagBox, _vis: 0, _bg: 0xd46a1e0a, _bc: 0xccff9e44, _bw: 1 },
			tagT: clTag, until: 0
		});
	}
	var calloutCursor = 0;
	function spawnCallout(targetP, text, bgArgb, fgArgb, icoKey, elemTag) {
		if (isAnyModalOpen()) return;
		var slot = calloutPool[calloutCursor++ % CALLOUT_CAP];
		var hasTag = !!(elemTag && String(elemTag).length > 0);
		var cw = 104;
		var pc = playerCenter(targetP);
		var rx = Math.max(4, Math.min(960 - cw - 4, Math.round(pc.x - cw * 0.5)));
		var ry = Math.max(16, Math.min(544 - 46, Math.round(pc.y + 2)));
		var isHeal = (String(text).charAt(0) === '+');
		var ik = icoKey || (isHeal ? 'hp_high' : 'hp_low');
		var accentRgb = isHeal ? 0x005cff8c : (elemTag === '雷' ? 0x006ce0ff : (elemTag === '火' ? 0x00ffa43c : (elemTag === '流' ? 0x00d296ff : 0x00ff5446)));
		var numCol = fgArgb || (0xff000000 | accentRgb);
		setPos(slot, rx, ry);
		B.setColor(slot.lineL, P.GRAD_FROM, accentRgb);
		B.setColor(slot.lineL, P.GRAD_TO,   0xcc000000 | accentRgb);
		B.setColor(slot.lineR, P.GRAD_FROM, 0xcc000000 | accentRgb);
		B.setColor(slot.lineR, P.GRAD_TO,   accentRgb);
		setImageKey(slot.ico, ik, AT(ik));
		if (hasTag) {
			setPos(slot.ico, 20, 6);
			setRect(slot.t, 38, 3, 28, 22);
			var sealBg = elemTag === '雷' ? 0xd412365e : (elemTag === '火' ? 0xd46c200c : 0xd43e1a58);
			var sealBc = 0xcc000000 | accentRgb;
			setBoxColors(slot.tagBox, sealBg, sealBc, 1);
			setText(slot.tagT, elemTag, elemTag === '雷' ? 0xffb6eeff : (elemTag === '火' ? 0xffffdc88 : 0xffe8c8ff));
			setVisible(slot.tagBox, true);
		} else {
			setPos(slot.ico, 30, 6);
			setRect(slot.t, 49, 3, 34, 22);
			setVisible(slot.tagBox, false);
		}
		setText(slot.t, text, numCol);
		setVisible(slot, true);
		B.animate(slot.id, P.INSET_T, ry - 28, 760, P.EASE_OUT);
		slot.until = __nn.now() + 900;
	}
	g.__nnSpawnCallout = spawnCallout;

	// Pooled Zero-Taffy FX Flying Cards (`$draw` / `$gain2` / `$give`) rendered in emitFxOverlay at silky 60 FPS!
	var FLY_CAP = 8;
	var flyCardPool = [];
	var flyCardCursor = 0;
	var flySpawnTotal = 0;
	for (var fli = 0; fli < FLY_CAP; fli++) {
		flyCardPool.push({
			active: false, tex: -1, startMs: 0, dur: 280,
			sx: 0, sy: 0, tx: 0, ty: 0, fw: 68, fh: 96, arcH: 20, until: 0
		});
	}
	var cardPlayMeta = typeof WeakMap === 'function' ? new WeakMap() : null;
	var tableAnimMap = typeof WeakMap === 'function' ? new WeakMap() : null;
	var handAnimMap  = typeof WeakMap === 'function' ? new WeakMap() : null;
	var ghostTableList = [];
	var prevArenaCards = [];
	var seatShakeMap = Object.create(null);
	var _activeShakeCount = 0;
	function seatKeyOf(p) {
		if (!p) return '';
		if (g.__noname && g.__noname.game && p === g.__noname.game.me) return 'me';
		for (var i = 0; i < MAX_OPP_SEATS; i++) if (seatPool[i].player === p) return 's' + i;
		return '';
	}
	function triggerSeatShake(p, amp) {
		var sk = seatKeyOf(p);
		if (sk) {
			if (!seatShakeMap[sk]) _activeShakeCount++;
			seatShakeMap[sk] = { startMs: __nn.now(), amp: amp || 4.5 };
		}
	}
	function seatPortraitCenter(s) {
		var campW = Math.round(s._w * 0.181);
		var avX = campW - 1;
		var avW = s._w - campW - 2;
		return { x: s._baseX + avX + avW * 0.5, y: s._baseY + s._h * 0.5 };
	}
	function playerCenter(p) {
		if (!p) return { x: 480, y: 245 };
		if (stoneBoardActive) {
			for (var sr0 = 0; sr0 < 2; sr0++) {
				for (var sc0 = 0; sc0 < STONE_SIDE_CAP; sc0++) {
					var sm0 = stoneMinions[sr0][sc0];
					if (sm0 && sm0._vis && sm0.player === p) return { x: sm0._x + 53.5, y: sm0._y + 57 };
				}
			}
		}
		if (chessBoardActive) {
			for (var ci0 = 0; ci0 < CHESS_CELL_CAP; ci0++) {
				var cc0 = chessCells[ci0];
				if (cc0 && cc0._vis && cc0.player === p) return { x: cc0._x + cc0._w * 0.5, y: cc0._y + cc0._h * 0.5 };
			}
		}
		if (g.__noname && g.__noname.game && p === g.__noname.game.me) {
			return seatPortraitCenter(meSeat);
		}
		for (var i = 0; i < MAX_OPP_SEATS; i++) {
			if (seatPool[i].player === p) return seatPortraitCenter(seatPool[i]);
		}
		return { x: 480, y: 245 };
	}
	function spawnFlyCard(fromX, fromY, toX, toY, cardObj, faceDown) {
		if (isAnyModalOpen()) return;
		var fl = flyCardPool[flyCardCursor++ % FLY_CAP];
		flySpawnTotal++;
		var fw = faceDown ? 42 : 68;
		var fh = faceDown ? 58 : 96;
		var ftex = (faceDown || !cardObj || !cardObj.name) ? getCardbackTex().tex : loadCardArt(cardObj).tex;
		var now = __nn.now();
		fl.active = (ftex >= 0);
		fl.tex = ftex;
		fl.startMs = now;
		fl.dur = faceDown ? 260 : 280;
		fl.sx = fromX - fw * 0.5;
		fl.sy = fromY - fh * 0.5;
		fl.tx = toX - fw * 0.5;
		fl.ty = toY - fh * 0.5;
		fl.fw = fw; fl.fh = fh;
		fl.arcH = faceDown ? 18 : 24;
		fl.until = now + fl.dur + 20;
	}

	// Native-HD VFX Pool + 60 FPS Elemental Particles + Chained Conduction Arcs + Damped Battlefield Shake + Targeting Beams
	var vfxActive = [];
	var vfxParticles = [];
	var conductionArcs = [];
	var slashBeams = [];
	var hitFxList = [];
	var seatFlashes = [];
	var flashSpawnTotal = 0;
	var fxShakeUntil = 0;
	var fxShakeStart = 0;
	var fxShakeMag = 0;
	var zhanhuoFireballs = [];
	var zhanhuoEmbers = [];
	var zhanhuoArrows = [];
	var _zhFbFrames = null;
	var lastAmbientZhanhuoMs = 0;
	function getZhanhuoFbFrames() {
		syncTexCacheEpoch();
		if (_zhFbFrames && _zhFbFrames.length === 10) return _zhFbFrames;
		var base = loadVfsTex('assets/vfx/fx_zhanhuo_fireball.png', 0);
		if (base < 0) return null;
		if (!__nn.tex_clone_uv) return null;
		var arr = [];
		for (var fi = 0; fi < 10; fi++) {
			var fc = fi % 5, fr = (fi / 5) | 0;
			arr.push(__nn.tex_clone_uv(
				base,
				(fc * 88 + 0.5) / 440.0,
				(fr * 364 + 0.5) / 728.0,
				((fc + 1) * 88 - 0.5) / 440.0,
				((fr + 1) * 364 - 0.5) / 728.0
			));
		}
		_zhFbFrames = arr;
		return arr;
	}
	function spawnZhanhuoBurst(isOpening) {
		if (activeVfxLevel <= 0 || isAnyModalOpen()) return;
		var fbFrames = getZhanhuoFbFrames();
		var emTex = loadVfsTex('assets/vfx/fx_zhanhuo_embers.png', 0);
		var arTex = loadVfsTex('assets/vfx/fx_zhanhuo_arrows.png', 0);
		var now = __nn.now();
		// Layer 1: Horizon Glowing Embers (`zchuoxinglizi` from `战火_背景.skel`) — pinned FLUSH to bottom edge (y + h === 544)
		// with normal alpha blend (NEVER Vita2D `(ONE,ONE)` additive on straight-alpha PNG, which blew up low-alpha halos!)
		if (emTex >= 0) {
			if (zhanhuoEmbers.length >= 2) zhanhuoEmbers.shift();
			zhanhuoEmbers.push({
				tex: emTex,
				h0: isOpening ? 316 : 250,
				h1: isOpening ? 276 : 230,
				alpha: isOpening ? 0.92 : 0.45,
				phase: (now & 7),
				startMs: now,
				dur: isOpening ? 4200 : 3200
			});
		}
		// Layer 2: Distant Flaming Arrow Volley (`wanjianjianhuo_00037` / `00061`) arcing cleanly past top edge
		if (arTex >= 0) {
			var arWaves = isOpening ? 3 : 1;
			var arOffs = [-24, 22, -12];
			for (var ai = 0; ai < arWaves; ai++) {
				if (zhanhuoArrows.length >= 4) zhanhuoArrows.shift();
				zhanhuoArrows.push({
					tex: arTex,
					cell: ai & 1,
					offsetX: isOpening ? arOffs[ai % arOffs.length] : ((now & 31) - 16),
					startY: 500 + (ai & 1) * 36,
					endY: -180,
					scale0: isOpening ? 1.24 : 1.12,
					scale1: 0.78,
					alpha: isOpening ? 0.84 : 0.42,
					startMs: now + (isOpening ? (120 + ai * 620) : 120),
					dur: isOpening ? 2400 : 2400
				});
			}
		}
		// Layer 3: Exact 1:1 `战火_背景.skel` (`dhuatoushihuozhu_0..3` & `_00000`) Catapult Fireballs:
		// bold blazing foreground-to-sky trails angled radially inward and sweeping ALL the way past y < 0!
		if (fbFrames) {
			var specs = isOpening ? [
				{ sx: -10, sy: 695, ex: 185, ey:  -80, sc0: 1.20, sc1: 0.34, d:   40, dur: 2950, ph: 0 }, // _3 far-left   (+14° /)
				{ sx: 585, sy: 780, ex: 558, ey: -210, sc0: 1.52, sc1: 0.96, d:  160, dur: 3200, ph: 3 }, // _00000 hero-C (-2°)
				{ sx: 315, sy: 695, ex: 405, ey:  -95, sc0: 1.10, sc1: 0.40, d:  360, dur: 2850, ph: 6 }, // _2 mid-left   (+6° /)
				{ sx: 760, sy: 725, ex: 665, ey: -105, sc0: 1.24, sc1: 0.52, d:  540, dur: 2950, ph: 1 }, // mid-right     (-7° \)
				{ sx:  95, sy: 735, ex: 265, ey: -115, sc0: 1.38, sc1: 0.76, d:  780, dur: 3100, ph: 4 }, // _0 hero-left  (+11° /)
				{ sx: 945, sy: 710, ex: 835, ey:  -75, sc0: 1.18, sc1: 0.42, d:  960, dur: 2900, ph: 7 }  // _1 far-right  (-8° \)
			] : [
				{ sx: 180 + ((now * 7) % 140), sy: 700, ex: 290 + ((now * 5) % 80), ey: -90, sc0: 1.05, sc1: 0.45, d: 0, dur: 2900, ph: 2 },
				{ sx: 740 - ((now * 11) % 120), sy: 700, ex: 650 - ((now * 5) % 80), ey: -90, sc0: 1.05, sc1: 0.45, d: 520, dur: 2900, ph: 6 }
			];
			for (var i = 0; i < specs.length; i++) {
				if (zhanhuoFireballs.length >= 12) zhanhuoFireballs.shift();
				var sp = specs[i];
				var rad = Math.atan2(sp.ex - sp.sx, sp.sy - sp.ey);
				zhanhuoFireballs.push({
					frames: fbFrames,
					startX: sp.sx,
					startY: sp.sy,
					endX: sp.ex,
					endY: sp.ey,
					cs: Math.round(Math.cos(rad) * 4096),
					sn: Math.round(Math.sin(rad) * 4096),
					scale0: sp.sc0,
					scale1: sp.sc1,
					alpha: isOpening ? 1.0 : 0.68,
					phase: sp.ph,
					startMs: now + sp.d,
					dur: sp.dur
				});
			}
		}
	}
	g.__nnSpawnZhanhuo = spawnZhanhuoBurst;
	function triggerFxShake(mag, durMs) {
		if (activeVfxLevel <= 0 || isAnyModalOpen()) return;
		var now = __nn.now();
		if (now < fxShakeUntil && fxShakeMag >= (mag || 4)) return;
		fxShakeStart = now;
		fxShakeUntil = now + (durMs || 260);
		fxShakeMag = mag || 4.0;
	}
	function spawnElementParticles(cx, cy, theme, count) {
		if (activeVfxLevel <= 0 || isAnyModalOpen()) return;
		var now = __nn.now();
		var n = Math.min(count || 12, 18);
		for (var i = 0; i < n; i++) {
			if (vfxParticles.length >= 48) vfxParticles.shift();
			var ang = (i / n) * 6.283185 + ((now * 0.017 + i * 1.618) % 0.7);
			var spd = 28 + ((i * 37 + (now & 63)) % 78);
			var vyOff = (theme === 'fire' || theme === 'venom') ? -42 : (theme === 'petal' ? 18 : 0);
			var grav = (theme === 'fire' || theme === 'venom' || theme === 'gold') ? -32 : (theme === 'petal' ? 24 : 95);
			vfxParticles.push({
				theme: theme,
				x: cx + Math.cos(ang) * 8,
				y: cy + Math.sin(ang) * 8,
				vx: Math.cos(ang) * spd,
				vy: Math.sin(ang) * spd + vyOff,
				grav: grav,
				sz: 3.0 + ((i * 13) % 4) * 0.9,
				startMs: now,
				dur: 420 + ((i * 53) % 340)
			});
		}
	}
	function spawnConductionArc(fromP, toP, isFire) {
		if (activeVfxLevel <= 0 || isAnyModalOpen() || !fromP || !toP || fromP === toP) return;
		if (conductionArcs.length >= 6) conductionArcs.shift();
		conductionArcs.push({ fromP: fromP, toP: toP, isFire: !!isFire, startMs: __nn.now(), dur: 520 });
	}
	function defaultPlayedCardAnchor() {
		if (stoneBoardActive || chessBoardActive) return { x: 88, y: 264 };
		var dy = promptBarObj._vis ? 208 : (skillBannerObj._vis ? 252 : 230);
		return { x: 480, y: dy + 106 };
	}
	function playerRect(p) {
		if (!p) return { x: 420, y: 175, w: 120, h: 140 };
		if (stoneBoardActive) {
			for (var sr0 = 0; sr0 < 2; sr0++) {
				for (var sc0 = 0; sc0 < STONE_SIDE_CAP; sc0++) {
					var sm0 = stoneMinions[sr0][sc0];
					if (sm0 && sm0._vis && sm0.player === p) {
						return { x: sm0._x, y: sm0._y, w: 92, h: 114 };
					}
				}
			}
		}
		if (chessBoardActive) {
			for (var ci0 = 0; ci0 < CHESS_CELL_CAP; ci0++) {
				var cc0 = chessCells[ci0];
				if (cc0 && cc0._vis && cc0.player === p) {
					return { x: cc0._x, y: cc0._y, w: cc0._w, h: cc0._h };
				}
			}
		}
		if (g.__noname && g.__noname.game && p === g.__noname.game.me) {
			return { x: meSeat._baseX, y: meSeat._baseY, w: meSeat._w, h: meSeat._h };
		}
		for (var i = 0; i < MAX_OPP_SEATS; i++) {
			if (seatPool[i].player === p) return { x: seatPool[i]._baseX, y: seatPool[i]._baseY, w: seatPool[i]._w, h: seatPool[i]._h };
		}
		return { x: 420, y: 175, w: 120, h: 140 };
	}
	function spawnSpineVfx(vfxKey, cx, cy, scale, anchorPlayer, anchorCard) {
		if (activeVfxLevel <= 0 || isAnyModalOpen()) return;
		var spec = VFX_SPECS[vfxKey];
		if (!spec) return;
		var now = __nn.now();
		var acx = anchorPlayer ? playerCenter(anchorPlayer).x : cx;
		var acy = anchorPlayer ? playerCenter(anchorPlayer).y : cy;
		// Spatial deduplication within 220ms (`nn_ui_shousha.c:5187-5193`)
		for (var k = 0; k < vfxActive.length; k++) {
			var av = vfxActive[k];
			var ex = av.player ? playerCenter(av.player).x : av.cx;
			var ey = av.player ? playerCenter(av.player).y : av.cy;
			if (av.key === vfxKey && (now - av.startMs) < 220 &&
			    Math.abs(ex - acx) < 36 && Math.abs(ey - acy) < 36) return;
		}
		var tex = loadVfsTexAsync(spec.path, 0);
		if (tex === -1) return;
		if (vfxActive.length >= 12) vfxActive.shift();
		var sc = scale || 1.0;
		var useCardBottom = !!(anchorCard && !anchorPlayer && !spec.global);
		var initCx = acx, initCy = acy;
		if (useCardBottom) {
			var defA = defaultPlayedCardAnchor();
			initCx = defA.x;
			initCy = defA.y;
		}
		var vCols = spec.cols || 1;
		var vFrames = spec.frames || 1;
		var vRows = Math.ceil(vFrames / vCols);
		var vCw = spec.cw || 208, vCh = spec.ch || 208;
		vfxActive.push({
			key: vfxKey, path: spec.path, tex: tex, cols: vCols, rows: vRows, frames: vFrames,
			cw: vCw, ch: vCh, sheetW: vCols * vCw, sheetH: vRows * vCh,
			ox: spec.ox || 0, oy: spec.oy || 0,
			ybot: spec.ybot || (vCh * 0.85),
			w: spec.w * sc, h: spec.h * sc,
			cx: initCx, cy: initCy,
			player: anchorPlayer || null,
			cardObj: useCardBottom ? anchorCard : null,
			cardName: (useCardBottom && anchorCard && anchorCard.name) ? String(anchorCard.name) : '',
			subCards: (useCardBottom && anchorCard && Array.isArray(anchorCard.cards)) ? anchorCard.cards : null,
			lockedDc: null,
			alignBottom: useCardBottom,
			isGlobal: !!spec.global,
			startMs: now, dur: spec.dur
		});
		// Matching 60 FPS elemental particle flourish for crisp kinetic impact!
		var pcx = anchorPlayer ? acx : initCx;
		var pcy = anchorPlayer ? acy : (useCardBottom ? (initCy - 42) : initCy);
		if (vfxKey === 'huosha' || vfxKey === 'huogong' || vfxKey === 'tengjiars' || vfxKey === 'zhuque') spawnElementParticles(pcx, pcy, 'fire', 14);
		else if (vfxKey === 'leisha' || vfxKey === 'shandian') spawnElementParticles(pcx, pcy, 'thunder', 14);
		else if (vfxKey === 'bingsha' || vfxKey === 'hanbing') spawnElementParticles(pcx, pcy, 'ice', 14);
		else if (vfxKey === 'shuiyan') spawnElementParticles(pcx, pcy, 'water', 14);
		else if (vfxKey === 'tao' || vfxKey === 'taoyuan' || vfxKey === 'zhiliao') spawnElementParticles(pcx, pcy, 'petal', 12);
		else if (vfxKey === 'du') spawnElementParticles(pcx, pcy, 'venom', 12);
		else if (vfxKey === 'jineng' || vfxKey === 'xianding' || vfxKey === 'wugu' || vfxKey === 'juedou' || vfxKey === 'pindian') spawnElementParticles(pcx, pcy, 'gold', 12);
		else if (vfxKey === 'hongsha' || vfxKey === 'heisha' || vfxKey === 'jiedao' || vfxKey === 'jisha') spawnElementParticles(pcx, pcy, 'blood', 10);
	}
	function spawnSlashBeam(fromP, toP) {
		if (activeVfxLevel <= 0 || isAnyModalOpen() || !fromP || !toP || fromP === toP) return;
		var a = playerCenter(fromP), b = playerCenter(toP);
		var now = __nn.now();
		// Deduplicate back-to-back $throw + $damage beams for the same src->dst within 260ms
		for (var k = 0; k < slashBeams.length; k++) {
			var sb = slashBeams[k];
			if ((now - sb.startMs) < 260 &&
			    Math.abs(sb.x0 - a.x) < 16 && Math.abs(sb.y0 - a.y) < 16 &&
			    Math.abs(sb.x1 - b.x) < 16 && Math.abs(sb.y1 - b.y) < 16) return;
		}
		if (slashBeams.length >= 4) slashBeams.shift();
		slashBeams.push({
			fromP: fromP, toP: toP,
			x0: a.x, y0: a.y, x1: b.x, y1: b.y,
			startMs: now, dur: 600
		});
	}
	function spawnHitFx(targetP, kind) {
		if (activeVfxLevel <= 0 || isAnyModalOpen() || !targetP) return;
		if (hitFxList.length >= 8) hitFxList.shift();
		hitFxList.push({ player: targetP, kind: kind || 1, startMs: __nn.now() });
	}
	function spawnSeatFlash(targetP, glowName) {
		flashSpawnTotal++;
		var idx = -1;
		if (g.__noname && g.__noname.game && targetP === g.__noname.game.me) idx = 99;
		else {
			for (var i = 0; i < MAX_OPP_SEATS; i++) if (seatPool[i].player === targetP) { idx = i; break; }
		}
		if (idx >= 0) seatFlashes.push({ idx: idx, glow: glowName || 'glow_red', until: __nn.now() + 420 });
	}
	function placeSpeechBubbleFor(player, msg, durMs) {
		if (!msg || isAnyModalOpen()) return;
		var nn = g.__noname;
		var pc = playerCenter(player);
		var pr = playerRect(player);
		var bw = CHAT_BUBBLE_W, bh = CHAT_BUBBLE_H;
		var bx, by, dir, tipX, tipY;
		if (pr.y >= 340) {
			// Bottom-left human player: cleanly above meSeat, arrow points DOWN straight at meSeat
			bx = 8;
			by = 302;
			dir = 'down';
			tipX = Math.max(bx + 18, Math.min(bx + bw - 18, Math.round(pc.x)));
			tipY = by + bh;
		} else if (pr.x >= 700) {
			// Right flank seat: cleanly left of speaker, arrow points RIGHT straight at speaker
			bx = Math.max(180, pr.x - bw - 12);
			by = Math.max(176, Math.min(280, Math.round(pc.y - bh * 0.5)));
			dir = 'right';
			tipX = bx + bw;
			tipY = Math.max(by + 15, Math.min(by + bh - 15, Math.round(pc.y)));
		} else if (pr.x < 120) {
			// Left flank seat: cleanly right of speaker, arrow points LEFT straight at speaker
			bx = pr.x + pr.w + 12;
			by = Math.max(176, Math.min(280, Math.round(pc.y - bh * 0.5)));
			dir = 'left';
			tipX = bx;
			tipY = Math.max(by + 15, Math.min(by + bh - 15, Math.round(pc.y)));
		} else {
			// Top arch seats: dock cleanly below the speaker card, arrow points UP straight at speaker!
			bx = Math.max(136, Math.min(960 - bw - 136, Math.round(pc.x - bw * 0.5)));
			by = Math.min(340, pr.y + pr.h + 10);
			dir = 'up';
			tipX = Math.max(bx + 18, Math.min(bx + bw - 18, Math.round(pc.x)));
			tipY = by;
		}
		var spName = (player && player.name) ? translateChar(player.name, nn && nn.get, nn && nn.lib) : '';
		var grpCol = (player && player.group) ? groupColorInfo(player.group).rim : 0xffffdf88;
		var cleanMsg = String(msg).replace(/\s+/g, ' ').trim();
		if (spName && cleanMsg.indexOf(spName + '：') === 0) cleanMsg = cleanMsg.slice(spName.length + 1).trim();
		else if (spName && cleanMsg.indexOf(spName + ':') === 0) cleanMsg = cleanMsg.slice(spName.length + 1).trim();
		if (cleanMsg.length > 15) cleanMsg = cleanMsg.slice(0, 14) + '…';

		chatBubbleObj.dir = dir;
		chatBubbleObj.tipX = tipX;
		chatBubbleObj.tipY = tipY;
		setPos(chatBubbleObj, bx, by);
		setBoxColors(chatBubbleDotObj, grpCol);
		setText(chatBubbleNameT, spName || '台词', grpCol);
		setText(chatBubbleT, cleanMsg);
		setVisible(chatBubbleObj, true);
		chatBubbleObj.until = __nn.now() + (durMs || 2200);
	}
	g.__nnPlaceSpeechBubbleFor = placeSpeechBubbleFor;
	function triggerSkillCutIn(player, skillId, get, lib) {
		if (!player || !skillId || isAnyModalOpen()) return;
		// Authentic upstream Spine equipment trigger VFX (`nn_ui_shousha.c:1836, 5579-5582`)
		var eqVfx = EQUIP_SKILL_VFX[skillId];
		if (eqVfx) {
			var epc = playerCenter(player);
			spawnSpineVfx(eqVfx, epc.x, epc.y, 1.0, player);
			return;
		}
		var skName = (get && get.translation) ? get.translation(skillId) : skillId;
		if (!skName || skName === skillId || skName.length > 8) return;
		var skInfo = (lib && lib.skill && lib.skill[skillId]) || null;
		var isLimited = !!(skInfo && (skInfo.limited || skInfo.juexingji || skInfo.dutySkill));
		var pName = translateChar(player.name, get, lib);
		var pTex = loadCharPortrait(player.name, 0, true);
		if (pTex >= 0) setImageKey(sbPortImg, 'sb:' + _skinVersion + ':' + player.name, pTex);
		else if (pTex === -2) setImageKey(sbPortImg, 'sb_pend:' + player.name, getCardbackTex().tex);
		var grpKey = (player.group && ['shu', 'wei', 'wu', 'qun', 'shen', 'jin'].indexOf(player.group) >= 0) ? player.group : 'qun';
		var kg = groupColorInfo(grpKey);
		B.setColor(sbMistL, P.GRAD_FROM, (kg.bg & 0x00ffffff));
		B.setColor(sbMistL, P.GRAD_TO,   (kg.bg & 0x00ffffff) | (isLimited ? 0x62000000 : 0x42000000));
		B.setColor(sbMistR, P.GRAD_FROM, (kg.bg & 0x00ffffff) | (isLimited ? 0x62000000 : 0x42000000));
		B.setColor(sbMistR, P.GRAD_TO,   (kg.bg & 0x00ffffff));
		if (isLimited) {
			setImageKey(sbCrestImg, 'xd:' + grpKey, AT('bg_xianding_' + grpKey));
			setText(sbLimObj.t, skInfo.juexingji ? '觉醒' : (skInfo.dutySkill ? '使命' : '限定'));
			setVisible(sbLimObj, true);
			spawnSpineVfx('xianding', 480, 224, 1.0, null);
		} else {
			setVisible(sbCrestImg, false);
			setVisible(sbLimObj, false);
		}
		var banY = 180;
		setPos(skillBannerObj, 224, banY);
		B.animate(skillBannerObj.id, P.INSET_L, 250, 180, P.EASE_OUT);
		skillBannerObj._x = 250;
		setText(sbTitleT, '【' + skName + '】', isLimited ? 0xffffec88 : 0xfffff4b8);
		setText(sbSubT, pName + (isLimited ? ' · 倾力发动' : ' · 发动技能'));
		setVisible(skillBannerObj, true);
		skillBannerObj.until = __nn.now() + (isLimited ? 1420 : 1120);
		// Centered golden Spine skill aura ring (`fx_jineng`) locked to player seat!
		// Show seat silk ribbon ONLY if Limited isn't dominating center, keeping seat clean & non-cluttered!
		var seatObj = (g.__noname && g.__noname.game && player === g.__noname.game.me) ? meSeat : null;
		if (!seatObj) {
			for (var i = 0; i < MAX_OPP_SEATS; i++) if (seatPool[i].player === player) { seatObj = seatPool[i]; break; }
		}
		if (seatObj) {
			if (!isLimited) {
				setText(seatObj.skPopObj.t, '【' + skName + '】');
				setVisible(seatObj.skPopObj, true);
				seatObj.skPopObj.until = __nn.now() + 1020;
			}
			var pc = playerCenter(player);
			spawnSpineVfx('jineng', pc.x, pc.y, 1.0, player);
		}
		// Speech line bubble if available in lib.translate['#' + skillId + '1']
		var line = lib && lib.translate && (lib.translate['#' + skillId + '1'] || lib.translate['#' + skillId]);
		if (line) placeSpeechBubbleFor(player, stripHtml(line), 2000);
	}

	// Long-Press Hand/Equip Card Rule Tooltip (positioned cleanly at y=210..314, strictly ABOVE promptBar y=322 & controls!)
	var cardTipOpen = false;
	var cardTipBox = makeBox(stage, 300, 210, 360, 104, {
		bg: 0xf0141210, radius: 6, borderColor: 0xffe4b854, borderWidth: 1, hidden: true, zIndex: 36, hitPass: 1, clip: 1
	});
	var cardTipTitle = makeText(cardTipBox, 12, 8, 266, 20, '', 2, 0xffffe8a4, 0);
	var cardTipTypePill = makeBox(cardTipBox, 286, 8, 62, 20, { bg: 0xdd2a2114, radius: 4, borderColor: 0xaa9c7e48, borderWidth: 1, hitPass: 1 });
	var cardTipTypeT = makeText(cardTipTypePill, 0, 2, 62, 16, '基本牌', 6, 0xfff5e4b8, 1);
	makeBox(cardTipBox, 12, 32, 336, 1, { bg: 0x66b49048, hitPass: 1 });
	var cardTipLines = [
		makeText(cardTipBox, 12, 38, 336, 18, '', 0, 0xfff4efe4, 0),
		makeText(cardTipBox, 12, 58, 336, 18, '', 0, 0xfff4efe4, 0),
		makeText(cardTipBox, 12, 78, 336, 18, '', 0, 0xffd2c6ac, 0)
	];
	var cardTipObj = { id: cardTipBox, _vis: 0, _x: 300, _y: 210, _bg: 0xf0141210, _bc: 0xffe4b854, _bw: 1 };
	function showCardTooltip(cardObj, anchorX, get, lib) {
		if (!cardObj || !cardObj.name) return;
		var cname = (get && get.translation) ? get.translation(cardObj.name) : cardObj.name;
		var info = (lib && lib.translate && lib.translate[cardObj.name + '_info']) ? lib.translate[cardObj.name + '_info'] : '标准卡牌效果。';
		var cType = (get && typeof get.type === 'function') ? get.type(cardObj) : '';
		var cTypeLbl = cType === 'trick' ? '锦囊牌' : (cType === 'delay' ? '延时锦囊' : (cType === 'equip' ? '装备牌' : '基本牌'));
		setText(cardTipTitle, '【' + cname + '】 ' + suitSymbol(cardObj.suit) + cardNumStr(cardObj.number));
		setText(cardTipTypeT, cTypeLbl);
		var ls = wrapCjkLines(info, 24, 3);
		for (var i = 0; i < 3; i++) setText(cardTipLines[i], i < ls.length ? ls[i] : '');
		var tx = Math.max(152, Math.min(960 - 360 - 152, Math.round(anchorX - 180)));
		setPos(cardTipObj, tx, 210);
		cardTipOpen = true;
		setVisible(cardTipObj, true);
	}
	function hideCardTooltip() {
		if (!cardTipOpen) return;
		cardTipOpen = false;
		setVisible(cardTipObj, false);
	}

	// Live Perf HUD (`L + R + SELECT` or `__nnPerfHud = true`, strictly top-left aligned at 4,4)
	var perfHudBox = makeBox(stage, 4, 4, 296, 36, {
		bg: 0xd80c1016, radius: 5, borderColor: 0xbb5cd6ff, borderWidth: 1, hidden: true, zIndex: 50, hitPass: 1, clip: 1
	});
	var perfHudL1 = makeText(perfHudBox, 8, 2, 280, 16, '', 6, 0xff7ce0ff, 0);
	var perfHudL2 = makeText(perfHudBox, 8, 18, 280, 16, '', 6, 0xffe8f4ff, 0);
	var perfHudObj = { id: perfHudBox, _vis: 0 };

	// ============================================================================
	// 6. Full-Height Vertical `style1` Mode-Cover Main Menu (`01_main_menu.png`)
	// ============================================================================
	var mainMenuOpen = (!__nn.is_test || !__nn.is_test()) && (__nn.reload_count ? __nn.reload_count() === 0 : true);
	var mainMenuFocus = 0;
	(function () {
		var savedM = readCfg().mode || 'identity';
		for (var mi0 = 0; mi0 < ALL_MODES.length; mi0++) {
			if (ALL_MODES[mi0].id === savedM) { mainMenuFocus = mi0; break; }
		}
	})();
	var MM_STRIDE = 114;
	var MM_MAX_SCROLL = Math.max(0, 20 + ALL_MODES.length * MM_STRIDE - 12 + 20 - 960);
	var MM_TRACK_X = 340, MM_TRACK_W = 280;
	var MM_THUMB_W = Math.round(MM_TRACK_W * (960 / (960 + MM_MAX_SCROLL)));
	var mmScrollX = 0, mmScrollTarget = 0, mmScrollVel = 0, mmLastDrawnScroll = -9999;
	var mmDragActive = false, mmDragStartX = 0, mmDragStartY = 0, mmDragLastX = 0, mmDragLastY = 0, mmDragMoved = false;
	var mainMenuSubDirty = false;
	function splashScrollToFocus(idx, snapNow) {
		var cardCx = 20 + idx * MM_STRIDE + 51;
		mmScrollTarget = Math.max(0, Math.min(MM_MAX_SCROLL, cardCx - 480));
		mmScrollVel = 0;
		if (snapNow) mmScrollX = mmScrollTarget;
	}
	splashScrollToFocus(mainMenuFocus, true);
	/* zIndex: 33 sits cleanly ABOVE all battle/HUD layers (<=32) and STRICTLY BELOW all modals
	 * (pile=34, log=37, menu=39, inspect=44, over=45, perfHud=50) so 设置菜单/操控指南/武将包
	 * open visibly on top of the main menu and receive 100% of touch hits! */
	var mainMenuBox = makeBox(stage, 0, 0, 960, 544, { bg: 0xff16120e, hidden: !mainMenuOpen, zIndex: 33, clip: 1 });
	mmBgImg = makeImage(mainMenuBox, 0, 0, 960, 544, { hidden: true });
	applyBgImage();
	var mainMenuObj = { id: mainMenuBox, _vis: mainMenuOpen ? 1 : 0 };

	// Plan A Top Imperial Dark-Gold Header Rail (`y=0..52`) + tapering gold hairline
	makeBox(mainMenuBox, 0, 0, 960, 52, { gradFrom: 0xe60e0b08, gradTo: 0xc814100c, gradDir: 1, hitPass: 1 });
	makeBox(mainMenuBox, 0, 52, 480, 1, { gradFrom: 0x00eac67a, gradTo: 0xbceac67a, gradDir: 3, hitPass: 1 });
	makeBox(mainMenuBox, 480, 52, 480, 1, { gradFrom: 0xbceac67a, gradTo: 0x00eac67a, gradDir: 3, hitPass: 1 });

	// Brand Left: 2x SSAA xingkai「无名杀」+ 1:1 xiaozhuan「殺」seal (`js/brand_header.png`) + sleek rounded version pill
	var mmBrandImg = makeImage(mainMenuBox, 18, 7, 142, 38, { hidden: true });
	var mmBrandFallbackT = makeText(mainMenuBox, 22, 10, 118, 32, '无名杀', 4, 0xfff4d892, 1);
	setVisible(mmBrandFallbackT, false);
	function syncBrandHeaderImg() {
		var bt = loadVfsTex('js/brand_header.png', 0);
		if (bt >= 0) {
			setImageKey(mmBrandImg, 'brand_hdr', bt);
			setVisible(mmBrandFallbackT, false);
		} else {
			setVisible(mmBrandImg, false);
			setVisible(mmBrandFallbackT, true);
		}
	}
	syncBrandHeaderImg();
	var mmVerPill = makeBox(mainMenuBox, 168, 17, 58, 19, { bg: 0xba282018, radius: 9, borderColor: 0x99caa058, borderWidth: 1, hitPass: 1 });
	makeText(mmVerPill, 0, 2, 58, 15, 'v1.11.7', 6, 0xffe4d2a8, 1);

	// Right 4 Unified Warm Bronze Utility Buttons (`设置` / `桌布:竹林` / `指南` / `退出`)
	var mmTopBtns = [];
	var mmTopSpecs = [
		{ x: 604, w: 72, label: '设置' },
		{ x: 684, w: 96, label: '桌布:' + (function () { for (var i = 0; i < BG_PRESETS.length; i++) if (BG_PRESETS[i].file === activeBgFile) return BG_PRESETS[i].name; return '龙纹'; })() },
		{ x: 788, w: 72, label: '指南' },
		{ x: 868, w: 72, label: '退出' }
	];
	var hitToMmTop = Object.create(null);
	for (var mti = 0; mti < 4; mti++) {
		var spT = mmTopSpecs[mti];
		var tb = makeBox(mainMenuBox, spT.x, 12, spT.w, 28, { bg: 0x01000000 });
		makeImage(tb, 0, 0, spT.w, 28, { tex: AT('btn_bg') });
		var tt = makeText(tb, 2, 5, spT.w - 4, 18, spT.label, 1, 0xfff6ead0, 1);
		mmTopBtns.push({ id: tb, t: tt });
		hitToMmTop[tb] = mti;
	}

	// All 11 Tall `102x340` Mode Cover Strips (`y=70` unfocused, `y=64` focused) — solid dark core + tight art fit (ZERO bottom background bleed!)
	var MM_VIS = ALL_MODES.length;
	var mmStripPool = [];
	var hitToMmStrip = Object.create(null);
	for (var msi = 0; msi < MM_VIS; msi++) {
		var sx = 20 + msi * MM_STRIDE;
		var sc = makeBox(mainMenuBox, sx, 70, 102, 340, { bg: 0xff16120e, radius: 6, borderColor: 0xaa4a3c2e, borderWidth: 1 });
		var scBezel = makeImage(sc, -8, -8, 118, 356, { tex: AT('style1_bezel') });
		// Tight full-bleed portrait inset (`3, 3, 96, 334`) so ZERO background ever peeks below the focused golden rim!
		var scImg = makeImage(sc, 3, 3, 96, 334, { hidden: true, radius: 4 });
		var scFocusWash = makeBox(sc, 3, 3, 96, 154, { gradFrom: 0x22fff8dc, gradTo: 0x00fff8dc, gradDir: 1, hidden: true, hitPass: 1 });
		var scFocusRim = makeBox(sc, 2, 2, 98, 336, { bg: 0x00000000, radius: 5, borderColor: 0xeefff0b8, borderWidth: 2, hidden: true, hitPass: 1 });
		makeBox(sc, 3, 246, 96, 91, { gradFrom: 0x000a0806, gradTo: 0x620a0806, gradDir: 1, hitPass: 1 });
		var scName = makeText(sc, 26, 222, 50, 112, '', 4, 0xfffffef0, 1);
		// Tight 9-slice fiery golden outer glow hugging the exact card perimeter cleanly
		var scGlow = makeImage(sc, -10, -10, 122, 360, { hidden: true, tex: AT('glow_orange') });
		mmStripPool.push({
			id: sc, _vis: 1, _x: sx, _y: 70, bezel: scBezel, img: scImg,
			focusWash: { id: scFocusWash, _vis: 0 }, focusRim: { id: scFocusRim, _vis: 0 },
			nameT: scName, glow: scGlow, modeIdx: msi
		});
		hitToMmStrip[sc] = msi;
	}

	// Centered Rounded Golden Scroll Track (`y=419`)
	makeBox(mainMenuBox, MM_TRACK_X, 419, MM_TRACK_W, 4, { bg: 0x38ffffff, radius: 2, hitPass: 1 });
	var mmProgFill = makeBox(mainMenuBox, MM_TRACK_X, 419, MM_THUMB_W, 4, { bg: 0xecf6d480, radius: 2, hitPass: 1 });
	var mmProgObj = { id: mmProgFill, _x: MM_TRACK_X, _y: 419, _w: MM_THUMB_W, _h: 4 };

	// Plan A Bottom 3-Zone Dark-Gold Command Dock (`y=432..544`)
	makeBox(mainMenuBox, 0, 432, 960, 112, { gradFrom: 0xde14100c, gradTo: 0xf60b0907, gradDir: 1, hitPass: 1 });
	makeBox(mainMenuBox, 0, 432, 480, 1, { gradFrom: 0x00eac67a, gradTo: 0xbceac67a, gradDir: 3, hitPass: 1 });
	makeBox(mainMenuBox, 480, 432, 480, 1, { gradFrom: 0xbceac67a, gradTo: 0x00eac67a, gradDir: 3, hitPass: 1 });

	// Zone 1 (Left): Mode Title + Rounded Index Pill (`01 / 11`) + 1-line Description
	var mmModeInfoT = makeText(mainMenuBox, 24, 441, 108, 26, '身份模式', 3, 0xfffce098, 0);
	var mmModeIdxBox = makeBox(mainMenuBox, 134, 445, 58, 19, { bg: 0xd034281a, radius: 9, borderColor: 0xb8caa058, borderWidth: 1, hitPass: 1 });
	var mmModeIdxT = makeText(mmModeIdxBox, 0, 2, 58, 15, '01 / 11', 6, 0xfff0daa8, 1);
	var mmModeDescT = makeText(mainMenuBox, 24, 472, 392, 18, '', 6, 0xffd0c6b2, 0);

	// Zone 2 (Middle-Right): Symmetric `<` [玩法: 8人标准] `>` Stepper (`x=434..734`)
	var mmSubPrevBtn = makeBox(mainMenuBox, 434, 446, 34, 38, { bg: 0x01000000 });
	makeImage(mmSubPrevBtn, 0, 0, 34, 38, { tex: AT('btn_bg') });
	makeText(mmSubPrevBtn, 0, 8, 34, 22, '<', 3, 0xfff4dca6, 1);
	var mmSubBtn = makeBox(mainMenuBox, 472, 446, 224, 38, { bg: 0x01000000 });
	makeImage(mmSubBtn, 0, 0, 224, 38, { tex: AT('btn_bg') });
	var mmSubT = makeText(mmSubBtn, 6, 10, 212, 18, '人数：8人标准', 0, 0xfffff2ce, 1);
	var mmSubNextBtn = makeBox(mainMenuBox, 700, 446, 34, 38, { bg: 0x01000000 });
	makeImage(mmSubNextBtn, 0, 0, 34, 38, { tex: AT('btn_bg') });
	makeText(mmSubNextBtn, 0, 8, 34, 22, '>', 3, 0xfff4dca6, 1);

	// Zone 3 (Far Right): Prominent Jade-Gold Primary Start CTA (`x=754..936`)
	var mmStartBtn = makeBox(mainMenuBox, 754, 444, 182, 42, { bg: 0x01000000 });
	makeImage(mmStartBtn, 0, 0, 182, 42, { tex: AT('btn_primary') });
	makeImage(mmStartBtn, 36, 12, 18, 18, { tex: AT('ico_cross') });
	makeText(mmStartBtn, 56, 10, 96, 22, '开始对局', 3, 0xfffffcee, 1);

	// Bottom Legend Strip (`y=502..544`) with delicate fading gold divider
	makeBox(mainMenuBox, 24, 500, 456, 1, { gradFrom: 0x00eac67a, gradTo: 0x48eac67a, gradDir: 3, hitPass: 1 });
	makeBox(mainMenuBox, 480, 500, 456, 1, { gradFrom: 0x48eac67a, gradTo: 0x00eac67a, gradDir: 3, hitPass: 1 });
	var mmFoot = makeBox(mainMenuBox, 168, 508, 636, 28, { bg: 0x00000000, hitPass: 1 });
	makeImage(mmFoot, 0,   4, 19, 19, { tex: AT('ico_dpad') });
	makeText(mmFoot,  24,  5, 110, 18, '选模式 / 切玩法', 6, 0xffd8ceb8, 0);
	makeImage(mmFoot, 146, 4, 18, 18, { tex: AT('ico_cross') });
	makeText(mmFoot,  169, 5, 72, 18, '进入对局', 6, 0xffd8ceb8, 0);
	makeImage(mmFoot, 250, 4, 18, 18, { tex: AT('ico_square') });
	makeText(mmFoot,  273, 5, 56, 18, '武将包', 6, 0xffd8ceb8, 0);
	makeImage(mmFoot, 340, 5, 36, 17, { tex: AT('ico_start') });
	makeText(mmFoot,  381, 5, 68, 18, '模式设置', 6, 0xffd8ceb8, 0);
	makeImage(mmFoot, 460, 4, 24, 18, { tex: AT('ico_touch') });
	makeText(mmFoot,  489, 5, 86, 18, '触控点选', 6, 0xffd8ceb8, 0);

	function curBgShortName() {
		for (var i = 0; i < BG_PRESETS.length; i++) if (BG_PRESETS[i].file === activeBgFile) return BG_PRESETS[i].name;
		return '龙纹';
	}
	// Authentic upstream sub-mode / 几v几 definitions aligned 1:1 with libnoname/noname v1.11.7 `library/index.js`
	var ID_MODE_LABELS = { normal: '标准', zhong: '明忠', stratagem: '谋攻', purple: '3v3v2' };
	var ID_COVER_PRESETS = [
		{ m: 'normal', n: '8' }, { m: 'normal', n: '5' }, { m: 'normal', n: '6' }, { m: 'normal', n: '7' },
		{ m: 'normal', n: '4' }, { m: 'normal', n: '3' }, { m: 'normal', n: '2' },
		{ m: 'zhong',  n: '8' }, { m: 'stratagem', n: '8' }, { m: 'purple', n: '8' }
	];
	var GZ_MODE_LABELS = { normal: '势备', yingbian: '应变', jiubian: '九变', old: '怀旧', free: '自由' };
	var GZ_COVER_PRESETS = [
		{ m: 'normal', n: '8' }, { m: 'normal', n: '6' }, { m: 'normal', n: '4' },
		{ m: 'yingbian', n: '8' }, { m: 'jiubian', n: '8' }, { m: 'old', n: '8' }, { m: 'free', n: '8' }
	];
	var VERSUS_MODES = [
		{ id: 'two',      label: '2v2 欢乐成双 (4人)', short: '2v2欢乐' },
		{ id: 'four',     label: '4v4 对抗 (8人)',     short: '4v4对抗' },
		{ id: 'three',    label: '3v3 统率三军 (6人)', short: '3v3统率' },
		{ id: 'guandu',   label: '4v4 官渡之战 (8人)', short: '4v4官渡' },
		{ id: 'jiange',   label: '4v4 守卫剑阁 (8人)', short: '4v4剑阁' },
		{ id: 'siguo',    label: '2v2v2v2 四国 (8人)', short: '2v2v2v2四国' },
		{ id: 'standard', label: '自由对决 (1v1~3v3)', short: '自由对决' }
	];
	var DOUDIZHU_MODES = [
		{ id: 'normal',  label: '1v2 休闲斗地主' },
		{ id: 'kaihei',  label: '1v2 开黑斗地主' },
		{ id: 'huanle',  label: '1v2 欢乐斗地主' },
		{ id: 'binglin', label: '1v2 兵临城下' },
		{ id: 'online',  label: '1v2 智斗三国' }
	];
	var SINGLE_MODES = [
		{ id: 'normal',      label: '1v1 新1v1 (按已启将/牌包)', short: '新1v1' },
		{ id: 'dianjiang',   label: '1v1 点将单挑 (全将/牌池)', short: '点将单挑' },
		{ id: 'changban',    label: '1v1 血战长坂坡 (按已启将/牌)', short: '血战长坂坡' },
		{ id: 'wuxianhuoli', label: '1v1 无限火力 (全将/牌池)', short: '无限火力' }
	];
	var CHESS_MODES = [
		{ id: 'combat', label: '自由战棋' },
		{ id: 'three',  label: '3v3 统率战棋' },
		{ id: 'leader', label: '君主战棋' }
	];
	var STONE_NUMS = ['1', '2', '3', '4', '6', '8'];
	var TAFANG_DIFFS = [
		{ id: '1', label: '简单' },
		{ id: '2', label: '普通' },
		{ id: '3', label: '困难' }
	];

	function findById(list, id) {
		for (var i = 0; i < list.length; i++) if (list[i].id === id) return i;
		return 0;
	}
	function getSubModeLabel(modeId) {
		var c = readCfg();
		if (modeId === 'identity') {
			var pn = String(c.player_number_mode_config_identity || '8');
			var im = c.identity_mode_mode_config_identity || 'normal';
			if (im === 'purple') return '玩法：3v3v2 身份 (8人) >';
			if (im === 'zhong')  return '玩法：8人明忠 >';
			if (im === 'stratagem') return '人数：' + pn + '人谋攻 >';
			return '人数：' + pn + '人标准' + (pn === '2' ? ' (1v1)' : '') + ' >';
		}
		if (modeId === 'guozhan') {
			var gpn = String(c.player_number_mode_config_guozhan || '8');
			var gm = c.guozhan_mode_mode_config_guozhan || 'normal';
			return '人数：' + gpn + '人' + (GZ_MODE_LABELS[gm] || '势备') + '国战 >';
		}
		if (modeId === 'versus') {
			var vm = c.versus_mode_mode_config_versus || 'two';
			return '玩法：' + VERSUS_MODES[findById(VERSUS_MODES, vm)].label + ' >';
		}
		if (modeId === 'doudizhu') {
			var dm = c.doudizhu_mode_mode_config_doudizhu || 'normal';
			return '玩法：' + DOUDIZHU_MODES[findById(DOUDIZHU_MODES, dm)].label + ' >';
		}
		if (modeId === 'single') {
			var sm = c.single_mode_mode_config_single || 'normal';
			return '玩法：' + SINGLE_MODES[findById(SINGLE_MODES, sm)].label + ' >';
		}
		if (modeId === 'boss') {
			return '玩法：1v3 Boss (' + (c.single_control_mode_config_boss ? '单控' : '联合作战') + ') >';
		}
		if (modeId === 'chess') {
			var cm = c.chess_mode_mode_config_chess || 'combat';
			return '玩法：' + CHESS_MODES[findById(CHESS_MODES, cm)].label + ' >';
		}
		if (modeId === 'stone') {
			var bn = String(c.battle_number_mode_config_stone || '1');
			return '玩法：' + bn + 'v' + bn + ' 出场' + bn + '人 >';
		}
		if (modeId === 'tafang') {
			var td = String(c.tafang_difficulty_mode_config_tafang || '2');
			return '难度：' + TAFANG_DIFFS[findById(TAFANG_DIFFS, td)].label + ' · 塔防 >';
		}
		if (modeId === 'connect') return '联机：1v1/2v2/3v3/4v4/身份 >';
		if (modeId === 'brawl')   return '玩法：百变乱斗 · 12 场景 >';
		return '经典默认规则 >';
	}
	function cycleSubModeFor(modeId, dir) {
		var step = (dir === -1) ? -1 : 1;
		var c = readCfg();
		if (modeId === 'identity') {
			var curM = c.identity_mode_mode_config_identity || 'normal';
			var curN = String(c.player_number_mode_config_identity || '8');
			var idx = 0;
			for (var i = 0; i < ID_COVER_PRESETS.length; i++) {
				if (ID_COVER_PRESETS[i].m === curM && (curM !== 'normal' || ID_COVER_PRESETS[i].n === curN)) { idx = i; break; }
			}
			var nxt = ID_COVER_PRESETS[(idx + step + ID_COVER_PRESETS.length) % ID_COVER_PRESETS.length];
			writeCfg({ identity_mode_mode_config_identity: nxt.m, player_number_mode_config_identity: nxt.n });
		} else if (modeId === 'guozhan') {
			var gm = c.guozhan_mode_mode_config_guozhan || 'normal';
			var gn = String(c.player_number_mode_config_guozhan || '8');
			var gi = 0;
			for (var j = 0; j < GZ_COVER_PRESETS.length; j++) {
				if (GZ_COVER_PRESETS[j].m === gm && (gm !== 'normal' || GZ_COVER_PRESETS[j].n === gn)) { gi = j; break; }
			}
			var gnxt = GZ_COVER_PRESETS[(gi + step + GZ_COVER_PRESETS.length) % GZ_COVER_PRESETS.length];
			writeCfg({ guozhan_mode_mode_config_guozhan: gnxt.m, player_number_mode_config_guozhan: gnxt.n });
		} else if (modeId === 'versus') {
			var vi = findById(VERSUS_MODES, c.versus_mode_mode_config_versus || 'two');
			var vn = VERSUS_MODES[(vi + step + VERSUS_MODES.length) % VERSUS_MODES.length];
			writeCfg({ versus_mode_mode_config_versus: vn.id });
		} else if (modeId === 'doudizhu') {
			var di = findById(DOUDIZHU_MODES, c.doudizhu_mode_mode_config_doudizhu || 'normal');
			var dn = DOUDIZHU_MODES[(di + step + DOUDIZHU_MODES.length) % DOUDIZHU_MODES.length];
			writeCfg({ doudizhu_mode_mode_config_doudizhu: dn.id });
		} else if (modeId === 'single') {
			var si = findById(SINGLE_MODES, c.single_mode_mode_config_single || 'normal');
			var sn = SINGLE_MODES[(si + step + SINGLE_MODES.length) % SINGLE_MODES.length];
			writeCfg({ single_mode_mode_config_single: sn.id });
		} else if (modeId === 'boss') {
			writeCfg({ single_control_mode_config_boss: !c.single_control_mode_config_boss });
		} else if (modeId === 'chess') {
			var ci = findById(CHESS_MODES, c.chess_mode_mode_config_chess || 'combat');
			var cn = CHESS_MODES[(ci + step + CHESS_MODES.length) % CHESS_MODES.length];
			writeCfg({ chess_mode_mode_config_chess: cn.id });
		} else if (modeId === 'stone') {
			var curB = String(c.battle_number_mode_config_stone || '1');
			var bi = Math.max(0, STONE_NUMS.indexOf(curB));
			writeCfg({ battle_number_mode_config_stone: STONE_NUMS[(bi + step + STONE_NUMS.length) % STONE_NUMS.length] });
		} else if (modeId === 'tafang') {
			var ti = findById(TAFANG_DIFFS, String(c.tafang_difficulty_mode_config_tafang || '2'));
			var tn = TAFANG_DIFFS[(ti + step + TAFANG_DIFFS.length) % TAFANG_DIFFS.length];
			writeCfg({ tafang_difficulty_mode_config_tafang: tn.id });
		}
	}
	function isLiveMatchReady(nn) {
		return !!(nn && nn.game && Array.isArray(nn.game.players) && nn.game.players.length > 0 && !g.inSplash && !(nn._status && nn._status.over));
	}
	function openMainMenuCover() {
		closeAllOverlays();
		if (!mainMenuSubDirty) {
			var curM = readCfg().mode || 'identity';
			for (var i = 0; i < ALL_MODES.length; i++) {
				if (ALL_MODES[i].id === curM) { mainMenuFocus = i; break; }
			}
		}
		splashScrollToFocus(mainMenuFocus, true);
		mmDragActive = false;
		mainMenuOpen = true;
		refreshMainMenu();
	}
	function updateMainMenuStripPositions() {
		var sxInt = Math.round(mmScrollX);
		mmLastDrawnScroll = sxInt;
		for (var i = 0; i < MM_VIS; i++) {
			var st = mmStripPool[i];
			var rx = 20 + i * MM_STRIDE - sxInt;
			var onScreen = (rx + 102 >= -20 && rx <= 980);
			setVisible(st, onScreen);
			if (onScreen) {
				var isFoc = (i === mainMenuFocus);
				setPos(st, rx, isFoc ? 64 : 70);
			}
		}
		var thumbX = MM_TRACK_X + (MM_MAX_SCROLL > 0 ? Math.round((mmScrollX / MM_MAX_SCROLL) * (MM_TRACK_W - MM_THUMB_W)) : 0);
		setPos(mmProgObj, thumbX, 419);
	}
	function refreshMainMenu() {
		setVisible(mainMenuObj, mainMenuOpen);
		if (!mainMenuOpen) return;
		syncBrandHeaderImg();
		setText(mmTopBtns[1].t, '桌布:' + curBgShortName());
		for (var i = 0; i < MM_VIS; i++) {
			var st = mmStripPool[i];
			var m = ALL_MODES[i];
			st.modeIdx = i;
			var isFoc = (i === mainMenuFocus);
			setVisible(st.glow, isFoc);
			setVisible(st.focusWash, isFoc);
			setVisible(st.focusRim, isFoc);
			var spPath = 'image/splash/style1_tall/' + m.id + '.jpg';
			var spTex = loadVfsTex(spPath, 0);
			if (spTex < 0) spTex = loadVfsTex('image/splash/style1/' + m.id + '.jpg', 0);
			if (spTex < 0) spTex = loadVfsTex('image/splash/style1_tall/identity.jpg', 0);
			setImageKey(st.img, 'sp1:' + m.id, spTex);
			var nChars = m.name.length;
			setPos(st.nameT, 26, nChars >= 3 ? 192 : 222);
			setText(st.nameT, toVerticalChars(m.name, 3), isFoc ? 0xfffffef0 : 0xfcfaf8f2);
		}
		updateMainMenuStripPositions();
		var fm = ALL_MODES[mainMenuFocus] || ALL_MODES[0];
		setText(mmModeInfoT, fm.full);
		var idxStr = (mainMenuFocus + 1 < 10 ? '0' : '') + (mainMenuFocus + 1) + ' / ' + ALL_MODES.length;
		setText(mmModeIdxT, idxStr);
		setText(mmModeDescT, (fm.desc || '').slice(0, 36));
		setText(mmSubT, getSubModeLabel(fm.id).replace(/\s*>\s*$/, ''));
	}
	g.__nnOpenMainMenu = function (open) {
		mainMenuOpen = !!open;
		_hudDirty = true;
		if (mainMenuOpen) {
			splashScrollToFocus(mainMenuFocus, true);
			mmDragActive = false;
		}
		refreshMainMenu();
	};

	// ============================================================================
	// 7. Authentic Shousha Choose-Character & Paginated Dialog (`02_choose_character.png`)
	// ============================================================================
	var DLG_PAGE_SIZE = 12;
	var DLG_GROUPS = [
		{ id: 'all',  label: '全部', bg: 0xee2a68a6 },
		{ id: 'wei',  label: '魏',   bg: 0xee24548c },
		{ id: 'shu',  label: '蜀',   bg: 0xeeb02c22 },
		{ id: 'wu',   label: '吴',   bg: 0xee227544 },
		{ id: 'qun',  label: '群',   bg: 0xee8a7322 },
		{ id: 'shen', label: '神',   bg: 0xee7840a0 },
		{ id: 'jin',  label: '晋',   bg: 0xee6a388c },
		{ id: 'ye',   label: '野',   bg: 0xee74325c }
	];
	var dlgGroupFilter = 'all';
	var dlgFilterActive = false;
	var dlgCtrlFocus = false;
	var prevCustomCtrlReady = false;
	var hasCustomCtrlNow = false;
	var dlgTargetPickActive = false;
	var dlgTargetPickFocus = false;

	// Smooth Hardware-Rounded Warm Dark-Bronze Dialog Panel (`radius: 12`, ZERO 4-corner notched glass!)
	var dlgBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x66050403, hidden: true, zIndex: 19, hitPass: 1 });
	var dlgBackdropObj = { id: dlgBackdrop, _vis: 0 };
	var dlgOverlay = makeBox(stage, 150, 56, 660, 312, {
		bg: 0xf21a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, hidden: true, zIndex: 20
	});
	var dlgOverlayObj = { id: dlgOverlay, _vis: 0, _x: 150, _y: 56, _w: 660, _h: 312, _bg: 0xf21a1510, _bc: 0xbbcaa058, _bw: 1 };

	var dlgPrevBtn = makeBox(dlgOverlay, 14, 5, 86, 26, { bg: 0x01000000, hidden: true });
	makeImage(dlgPrevBtn, 0, 0, 86, 26, { tex: AT('btn_bg') });
	makeImage(dlgPrevBtn, 8, 6, 18, 14, { tex: AT('ico_l') });
	var dlgPrevT = makeText(dlgPrevBtn, 26, 4, 54, 18, '上页', 0, 0xfff5e4c0, 1);
	var dlgPrevObj = { id: dlgPrevBtn, _vis: 0 };
	var dlgNextBtn = makeBox(dlgOverlay, 560, 5, 86, 26, { bg: 0x01000000, hidden: true });
	makeImage(dlgNextBtn, 0, 0, 86, 26, { tex: AT('btn_bg') });
	var dlgNextT = makeText(dlgNextBtn, 6, 4, 54, 18, '下页', 0, 0xfff5e4c0, 1);
	makeImage(dlgNextBtn, 60, 6, 18, 14, { tex: AT('ico_r') });
	var dlgNextObj = { id: dlgNextBtn, _vis: 0 };
	var dlgTitleT = makeText(dlgOverlay, 106, 7, 448, 24, '选择角色', 3, 0xfffff2d4, 1);

	// Faction filter pills for 自由选将 (>12 generals, 8 pills including 晋 & 野心家!)
	var dlgFilterBar = makeBox(dlgOverlay, 21, 31, 618, 22, { bg: 0x00000000, hidden: true, hitPass: 1 });
	var dlgFilterBarObj = { id: dlgFilterBar, _vis: 0 };
	var dlgFilterBtns = [];
	var hitToDlgFilter = Object.create(null);
	for (var dfi = 0; dfi < DLG_GROUPS.length; dfi++) {
		var dfb = makeBox(dlgFilterBar, dfi * 78, 0, 72, 21, {
			bg: 0xaa1c1814, radius: 4, borderColor: 0x887c7058, borderWidth: 1
		});
		var dft = makeText(dfb, 0, 2, 72, 17, DLG_GROUPS[dfi].label, 1, 0xfff4ecd8, 1);
		dlgFilterBtns.push({ id: dfb, _bg: 0xaa1c1814, _bc: 0x887c7058, _bw: 1, txt: dft, grp: DLG_GROUPS[dfi] });
		hitToDlgFilter[dfb] = DLG_GROUPS[dfi].id;
	}

	// Up to 12 character / card choice buttons (uses carved `ui/camp_*.png` + `ui/rarity_*.png` + `ui/glow_orange.png`!)
	var dlgBtnPool = [];
	var hitToDlgIdx = Object.create(null);
	for (var bi = 0; bi < DLG_PAGE_SIZE; bi++) {
		var col = bi % 6, row = (bi / 6) | 0;
		var bx = 19 + col * 106, by = 36 + row * 130;
		var dbtn = makeBox(dlgOverlay, bx, by, 92, 122, { bg: 0x01000000, radius: 10, borderColor: 0x00000000, borderWidth: 0, hidden: true });
		var dGlow = makeImage(dbtn, -9, -8, 110, 138, { hidden: true, tex: AT('glow_orange') });
		var dPort = makeImage(dbtn, 16, 2, 74, 118, { hidden: true });
		var dCard = makeImage(dbtn, 0, 0, 92, 122, { hidden: true });
		var dFrame = makeImage(dbtn, 0, 0, 92, 122, { hidden: true, tex: AT('camp_shu') });
		var dRar  = makeImage(dbtn, 18, 92, 26, 23, { hidden: true, tex: AT('rarity_epic') });
		var dDim = makeBox(dbtn, 0, 0, 92, 122, { bg: 0xaa0b0907, radius: 8, hidden: true, hitPass: 1 });
		var dDimObj = { id: dDim, _vis: 0, _x: 0, _y: 0, _w: 92, _h: 122 };
		var dSelTag = makeBox(dbtn, 20, 96, 36, 18, { bg: 0x00000000, hidden: true, hitPass: 1 });
		makeImage(dSelTag, 0, 0, 36, 18, { tex: AT('tag_crimson') });
		var dSelT = makeText(dSelTag, 0, 1, 36, 15, '已选', 6, 0xffffffff, 1);
		var dSelObj = { id: dSelTag, _vis: 0, _x: 20, _y: 96, t: dSelT };
		var dHpIco = makeImage(dbtn, 62, 100, 14, 14, { hidden: true, tex: AT('hp_high') });
		var dHpT   = makeText(dbtn, 76, 100, 14, 14, '', 6, 0xffffffff, 0);
		dHpT._x = 76; dHpT._y = 100;
		var dNameV = makeText(dbtn, 1, 20, 16, 78, '', 6, 0xfff8f4e8, 1);
		var dCardNum = makeText(dbtn, 4, 4, 20, 16, '', 5, 0xff16161a, 1);
		var dCardSuit = makeText(dbtn, 4, 18, 20, 16, '', 5, 0xffc8241c, 1);
		var dTxtDot = makeBox(dbtn, 16, 21, 10, 10, { bg: 0xaa9c8254, radius: 5, hidden: true, hitPass: 1 });
		var dPlainT = makeText(dbtn, 6, 36, 80, 48, '', 0, 0xfff6ecd8, 1);
		var dZoneB = makeBox(dbtn, 50, 4, 38, 18, { bg: 0xdd282018, radius: 9, borderColor: 0xbbcaa058, borderWidth: 1, hidden: true, hitPass: 1 });
		var dZoneT = makeText(dZoneB, 0, 1, 38, 16, '', 6, 0xffffffff, 1);
		var dZoneObj = { id: dZoneB, _vis: 0, _x: 50, _y: 4, _w: 38, _h: 18, _bg: 0xdd282018, t: dZoneT };
		dlgBtnPool.push({
			id: dbtn, _vis: 0, _x: bx, _y: by, _w: 92, _h: 122, _bg: 0x01000000, _bc: 0x00000000, _bw: 0,
			glow: dGlow, portImg: dPort, cardImg: dCard, frameImg: dFrame, rarImg: dRar, dimObj: dDimObj,
			selObj: dSelObj, hpIco: dHpIco, hpT: dHpT, nameV: dNameV,
			cardNum: dCardNum, cardSuit: dCardSuit,
			txtDot: { id: dTxtDot, _vis: 0, _x: 16, _y: 21, _bg: 0xaa9c8254 },
			plainT: dPlainT, zoneBadge: dZoneObj,
			btnNode: null
		});
		hitToDlgIdx[dbtn] = bi;
	}

	// Authentic Choose-Character Identity/Seat Setting Rows + Skill Preview Footer (`02_choose_character.png` + Guozhan Seat Row!)
	var dlgSettingBox = makeBox(dlgOverlay, 16, 170, 628, 118, { bg: 0x00000000, hidden: true, hitPass: 1 });
	var dlgSettingObj = { id: dlgSettingBox, _vis: 0, _x: 16, _y: 170 };
	var dlgIdRow = makeBox(dlgSettingBox, 0, 0, 628, 46, { bg: 0x00000000, hitPass: 1 });
	var dlgIdRowObj = { id: dlgIdRow, _vis: 1 };
	makeText(dlgIdRow, 0, 0, 628, 18, '选择身份', 1, 0xffe4d8bc, 1);
	var dlgIdOpts = [
		{ id: 'random', label: '随机' }, { id: 'zhu', label: '主公' },
		{ id: 'zhong', label: '忠臣' }, { id: 'fan', label: '反贼' }, { id: 'nei', label: '内奸' }
	];
	var dlgIdBtns = [];
	var hitToDlgIdOpt = Object.create(null);
	for (var idi = 0; idi < dlgIdOpts.length; idi++) {
		var idb = makeBox(dlgIdRow, 134 + idi * 74, 20, 66, 24, { bg: 0xcc261e17, radius: 12, borderColor: 0x88b49658, borderWidth: 1 });
		var idbt = makeText(idb, 0, 3, 66, 18, dlgIdOpts[idi].label, 1, 0xfff0ece0, 1);
		dlgIdBtns.push({ id: idb, _bg: 0xcc261e17, _bc: 0x88b49658, _bw: 1, t: idbt, opt: dlgIdOpts[idi] });
		hitToDlgIdOpt[idb] = dlgIdOpts[idi].id;
	}
	var dlgSeatRow = makeBox(dlgSettingBox, 0, 48, 628, 46, { bg: 0x00000000, hitPass: 1 });
	var dlgSeatRowObj = { id: dlgSeatRow, _vis: 1, _x: 0, _y: 48 };
	makeText(dlgSeatRow, 0, 0, 628, 18, '选择座位', 0, 0xffe4d8bc, 1);
	var dlgSeatBtns = [];
	var hitToDlgSeatOpt = Object.create(null);
	for (var sbi = 0; sbi < 8; sbi++) {
		var sb2 = makeBox(dlgSeatRow, 86 + sbi * 58, 20, 50, 22, { bg: 0xcc261e17, radius: 11, borderColor: 0x88b49658, borderWidth: 1 });
		var sb2t = makeText(sb2, 0, 2, 50, 18, SEAT_CN[sbi], 0, 0xfff0ece0, 1);
		dlgSeatBtns.push({ id: sb2, _vis: 1, _x: 86 + sbi * 58, _y: 20, _bg: 0xcc261e17, _bc: 0x88b49658, _bw: 1, t: sb2t, pos: sbi + 1, domNode: null });
		hitToDlgSeatOpt[sb2] = sbi + 1;
	}
	var dlgSkillPrevT = makeText(dlgSettingBox, 20, 96, 494, 20, '', 0, 0xffe8dcc0, 1);
	var dlgSkillTriImg = makeImage(dlgSettingBox, 520, 96, 18, 18, { tex: AT('ico_triangle') });
	var dlgSkillTriTxt = makeText(dlgSettingBox, 542, 97, 60, 18, '详情', 0, 0xffe8dcc0, 0);

	// ============================================================================
	// 8. Ornate Parchment Scroll Dialog (`ui/dialog.png`) for 观星 (`chooseToMove`) & 顺手/过拆 (`choosePlayerCard`)
	// ============================================================================
	var moveActive = false;
	var moveTopList = [];
	var moveBotList = [];
	var moveRow = 0;
	var moveIdx = 0;
	var moveLastEv = null;
	var moveIsNew = false;
	var moveSwapSel = null; // { r, c } for swap-only move modes (e.g. 七星)
	var moveOkAllowed = true;
	var focusZoneRow = 0;
	var focusZoneCol = 0;

	var scrollBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x88050403, hidden: true, zIndex: 24, hitPass: 1 });
	var scrollBackdropObj = { id: scrollBackdrop, _vis: 0 };
	var scrollOverlay = makeBox(stage, 104, 29, 752, 486, { bg: 0x00000000, hidden: true, zIndex: 25 });
	makeImage(scrollOverlay, 0, 0, 752, 486, { tex: AT('dialog') });
	var scrollTitleT = makeText(scrollOverlay, 140, 9, 472, 24, '观星：请调整牌堆顶与牌堆底的牌序', 3, 0xfffff0c8, 1);
	var scrollOverlayObj = { id: scrollOverlay, _vis: 0 };

	// Two horizontal parchment zones for Guanxing / Qixing / Gongxin (strictly inside beige scroll interior x=72..680, w=608!)
	var gxZoneBoxes = [
		makeBox(scrollOverlay, 72, 56, 608, 150, { bg: 0x22000000, borderColor: 0xaa9c7e48, borderWidth: 1, hitPass: 1 }),
		makeBox(scrollOverlay, 72, 218, 608, 146, { bg: 0x1a000000, borderColor: 0x88846a40, borderWidth: 1, hitPass: 1 })
	];
	var gxZoneL0 = makeBox(gxZoneBoxes[0], 6, 6, 86, 138, { bg: 0xaa503c28, hitPass: 1 });
	var moveTopTitle = makeText(gxZoneL0, 2, 46, 82, 20, '置于牌堆顶', 1, 0xfff8f0dc, 1);
	var moveTopLbl = makeText(gxZoneL0, 2, 108, 82, 18, '(0张)', 1, 0xffe4d8b8, 1);
	var gxZoneL1 = makeBox(gxZoneBoxes[1], 6, 6, 86, 134, { bg: 0xaa503c28, hitPass: 1 });
	var moveBotTitle = makeText(gxZoneL1, 2, 44, 82, 20, '置于牌堆底', 1, 0xfff8f0dc, 1);
	var moveBotLbl = makeText(gxZoneL1, 2, 104, 82, 18, '(0张)', 1, 0xffe4d8b8, 1);

	var MOVE_ROW_CAP = 7;
	var moveCards = [[], []];
	var hitToMoveSlot = Object.create(null);
	for (var mr = 0; mr < 2; mr++) {
		for (var mc = 0; mc < MOVE_ROW_CAP; mc++) {
			var mx = 172 + mc * 71;
			var my = (mr === 0 ? 80 : 240);
			var mb = makeBox(scrollOverlay, mx, my, 70, 100, { bg: 0x01000000, hidden: true });
			var mSh = makeImage(mb, -5, -4, 80, 110, { tex: AT('card_shadow') });
			var mArt = makeImage(mb, 0, 0, 70, 100, { hidden: true });
			var mNum = makeText(mb, 3, 3, 18, 15, '', 5, 0xff16161a, 1);
			var mSuit = makeText(mb, 3, 16, 18, 15, '', 5, 0xffc8241c, 1);
			var mOrdB = makeBox(mb, 50, 80, 16, 16, { bg: mr === 0 ? 0xeec42c24 : 0xee2464b4, radius: 3, hitPass: 1 });
			var mOrdT = makeText(mOrdB, 0, 1, 16, 14, String(mc + 1), 6, 0xffffffff, 1);
			var mGlow = makeImage(mb, -4, -4, 78, 108, { hidden: true, tex: AT('card_select') });
			moveCards[mr].push({ id: mb, _vis: 0, _x: mx, _y: my, glow: mGlow, artImg: mArt, numT: mNum, suitT: mSuit, ordT: mOrdT });
			hitToMoveSlot[mb] = { r: mr, c: mc };
		}
	}
	var moveLeftBtn = makeBox(scrollOverlay, 76, 380, 76, 32, { bg: 0x01000000 });
	makeImage(moveLeftBtn, 0, 0, 76, 32, { tex: AT('btn_bg') });
	makeText(moveLeftBtn, 0, 6, 76, 18, '< 前移', 1, 0xfff8f0dc, 1);
	var moveRightBtn = makeBox(scrollOverlay, 160, 380, 76, 32, { bg: 0x01000000 });
	makeImage(moveRightBtn, 0, 0, 76, 32, { tex: AT('btn_bg') });
	makeText(moveRightBtn, 0, 6, 76, 18, '后移 >', 1, 0xfff8f0dc, 1);
	var moveConfirmBtn = makeBox(scrollOverlay, 296, 375, 134, 42, { bg: 0x01000000 });
	var moveConfirmImg = makeImage(moveConfirmBtn, 0, 0, 134, 42, { tex: AT('btn_primary') });
	makeText(moveConfirmBtn, 0, 9, 134, 22, '确定', 3, 0xffffffff, 1);
	var moveCancelBtn = makeBox(scrollOverlay, 446, 377, 120, 38, { bg: 0x01000000 });
	makeImage(moveCancelBtn, 0, 0, 120, 38, { tex: AT('btn_bg') });
	makeText(moveCancelBtn, 0, 8, 120, 20, '取消', 3, 0xfff8f0dc, 1);
	var moveCancelObj = { id: moveCancelBtn, _vis: 1 };
	// PS Vita icon footer centered inside parchment scroll (`w=752`, center=376)
	makeImage(scrollOverlay, 168, 434, 24, 19, { tex: AT('ico_touch') });
	makeText(scrollOverlay, 196, 434, 146, 18, '点击卡牌切换区/互换', 0, 0xff4c3824, 0);
	makeImage(scrollOverlay, 356, 435, 24, 18, { tex: AT('ico_l') });
	makeImage(scrollOverlay, 386, 435, 24, 18, { tex: AT('ico_r') });
	makeText(scrollOverlay, 414, 434, 90, 18, '调整同区顺序', 0, 0xff4c3824, 0);
	makeImage(scrollOverlay, 512, 434, 20, 20, { tex: AT('ico_circle') });
	makeText(scrollOverlay, 536, 434, 48, 18, '取消/确', 0, 0xff4c3824, 0);

	function getMoveContainers(ev, dlg) {
		var containers = [];
		if (moveIsNew && dlg && dlg.itemContainers && dlg.itemContainers.length >= 5) {
			containers.push(dlg.itemContainers[2], dlg.itemContainers[4]);
			return containers;
		}
		if (Array.isArray(ev && ev.buttonss) && ev.buttonss.length >= 2) return ev.buttonss.slice(0, 2);
		if (dlg && dlg.content && dlg.content.childNodes) {
			for (var i = 0; i < dlg.content.childNodes.length; i++) {
				var ch = dlg.content.childNodes[i];
				if (ch && ch.classList && ch.classList.contains('buttons')) containers.push(ch);
			}
		}
		return containers;
	}

	function syncMoveDomState(nn) {
		var ev = nn && nn._status && nn._status.event;
		if (!ev || (ev.name !== 'chooseToMove' && ev.name !== 'chooseToMove_new')) return true;
		var dlg = ev.dialog || (nn.ui && nn.ui.dialog);
		var containers = getMoveContainers(ev, dlg);
		if (containers.length >= 2) {
			containers[0].childNodes.length = 0;
			containers[1].childNodes.length = 0;
			for (var a = 0; a < moveTopList.length; a++) {
				moveTopList[a].parentNode = containers[0];
				containers[0].childNodes.push(moveTopList[a]);
			}
			for (var b = 0; b < moveBotList.length; b++) {
				moveBotList[b].parentNode = containers[1];
				containers[1].childNodes.push(moveBotList[b]);
			}
		}
		var topCards = moveTopList.map(function (n) { return (n && n.link) ? n.link : n; });
		var botCards = moveBotList.map(function (n) { return (n && n.link) ? n.link : n; });
		if (Array.isArray(ev.moved)) {
			ev.moved[0] = topCards;
			ev.moved[1] = botCards;
		} else {
			ev.moved = [topCards, botCards];
		}
		var ok = true;
		if (typeof ev.filterOk === 'function') {
			try { ok = !!ev.filterOk(ev.moved); } catch (e) { ok = true; }
		}
		moveOkAllowed = ok;
		if (moveIsNew && nn.ui && nn.ui.create && typeof nn.ui.create.confirm === 'function') {
			try {
				var curCustom = nn.ui.confirm && nn.ui.confirm.custom;
				if (ok) nn.ui.create.confirm('o', curCustom);
				else if (!ev.forced) nn.ui.create.confirm('c', curCustom);
			} catch (e) {}
		}
		return ok;
	}

	function tryMoveOrSwapCard(nn, row, col) {
		var ev = nn && nn._status && nn._status.event;
		if (!ev || (ev.name !== 'chooseToMove' && ev.name !== 'chooseToMove_new')) return;
		var srcA = row === 0 ? moveTopList : moveBotList;
		var dstA = row === 0 ? moveBotList : moveTopList;
		if (col < 0 || col >= srcA.length) return;
		var node = srcA[col];
		var otherRow = 1 - row;
		var canTransfer = true;
		if (typeof ev.filterMove === 'function') {
			try { canTransfer = !!ev.filterMove(node, otherRow, ev.moved); } catch (e) { canTransfer = false; }
		}
		if (moveSwapSel) {
			if (moveSwapSel.r === row && moveSwapSel.c === col) {
				moveSwapSel = null;
				return;
			}
			var prevArr = moveSwapSel.r === 0 ? moveTopList : moveBotList;
			var prevNode = prevArr[moveSwapSel.c];
			var canSwap = true;
			if (typeof ev.filterMove === 'function') {
				try { canSwap = !!ev.filterMove(prevNode, node, ev.moved); } catch (e) { canSwap = false; }
			}
			if (prevNode && canSwap) {
				prevArr[moveSwapSel.c] = node;
				srcA[col] = prevNode;
				moveSwapSel = null;
				moveRow = row; moveIdx = col;
				syncMoveDomState(nn);
				return;
			}
			moveSwapSel = null;
		}
		if (canTransfer) {
			dstA.push(srcA.splice(col, 1)[0]);
			moveRow = otherRow;
			moveIdx = dstA.length - 1;
			syncMoveDomState(nn);
		} else {
			/* Swap-only move dialog (e.g. 诸葛亮 七星): arm first card, tap second card to swap! */
			moveSwapSel = { r: row, c: col };
			moveRow = row;
			moveIdx = col;
		}
	}

	function commitMoveDialog(nn, isCancel) {
		var ev = nn && nn._status && nn._status.event;
		if (!ev || (ev.name !== 'chooseToMove' && ev.name !== 'chooseToMove_new')) return;
		var moveObj = (ev.custom) || {};
		if (isCancel) {
			if (ev.forced) return;
			resetClickFlags(nn);
			if (moveObj.replace && typeof moveObj.replace.confirm === 'function') {
				moveObj.replace.confirm(false);
			} else if (findConfirmBtn(nn.ui, 'cancel', false)) {
				g.__nnClick.cancel();
			} else if (moveIsNew && nn.ui && nn.ui.confirm && typeof nn.ui.confirm.custom === 'function') {
				nn.ui.confirm.custom('cancel');
			}
			resetClickFlags(nn);
			return;
		}
		var ok = syncMoveDomState(nn);
		if (!ok) return;
		resetClickFlags(nn);
		if (moveObj.replace && typeof moveObj.replace.confirm === 'function') {
			moveObj.replace.confirm(true);
		} else if (findConfirmBtn(nn.ui, 'ok', false)) {
			g.__nnClick.ok();
		} else if (moveIsNew && nn.ui && nn.ui.confirm && typeof nn.ui.confirm.custom === 'function') {
			nn.ui.confirm.custom('ok');
		} else if (typeof ev.switchToAuto === 'function') {
			ev.switchToAuto();
		}
		resetClickFlags(nn);
	}

	// Dedicated Parchment Scroll (`14_zone_cardpick.png`) for 顺手牵羊 / 过河拆桥 (`choosePlayerCard`)
	var ZONE_ROW_CAP = 10;
	var zonePickActive = false;
	var zoneScroll = makeBox(stage, 104, 29, 752, 486, { bg: 0x00000000, hidden: true, zIndex: 25 });
	makeImage(zoneScroll, 0, 0, 752, 486, { tex: AT('dialog') });
	var zoneTitleT = makeText(zoneScroll, 120, 9, 512, 24, '请选择目标的一张牌', 3, 0xfffff0c8, 1);
	var zoneScrollObj = { id: zoneScroll, _vis: 0 };
	var zoneNames = ['手牌区', '装备区', '判定区'];
	var zoneRowCards = [[], [], []];
	var hitToZoneCard = Object.create(null);
	for (var zr = 0; zr < 3; zr++) {
		var zrb = makeBox(zoneScroll, 72, 54 + zr * 106, 608, 98, { bg: 0x1c000000, borderColor: 0xaa9c7e48, borderWidth: 1, hitPass: 1 });
		var zrl = makeBox(zrb, 6, 6, 86, 86, { bg: 0xaa503c28, hitPass: 1 });
		makeText(zrl, 2, 34, 82, 20, zoneNames[zr], 1, 0xfff8f0dc, 1);
		for (var zc = 0; zc < ZONE_ROW_CAP; zc++) {
			var zcx = 172 + zc * 72, zcy = 59 + zr * 106;
			var zcb = makeBox(zoneScroll, zcx, zcy, 64, 88, { bg: 0x01000000, hidden: true });
			var zcGlow = makeImage(zcb, -6, -5, 76, 98, { hidden: true, tex: AT('glow_orange') });
			var zcArt = makeImage(zcb, 0, 0, 64, 88, { tex: AT('cardback') });
			var zcNum = makeText(zcb, 3, 3, 16, 14, '', 5, 0xff16161a, 1);
			var zcSuit = makeText(zcb, 3, 15, 16, 14, '', 5, 0xffc8241c, 1);
			zoneRowCards[zr].push({ id: zcb, _vis: 0, _x: zcx, _y: zcy, glow: zcGlow, artImg: zcArt, numT: zcNum, suitT: zcSuit, btnNode: null });
			hitToZoneCard[zcb] = { r: zr, c: zc };
		}
	}
	var zoneOkBtn = makeBox(zoneScroll, 241, 384, 134, 42, { bg: 0x01000000 });
	makeImage(zoneOkBtn, 0, 0, 134, 42, { tex: AT('btn_primary') });
	makeText(zoneOkBtn, 0, 9, 134, 22, '确定', 3, 0xffffffff, 1);
	var zoneCancelBtn = makeBox(zoneScroll, 391, 386, 120, 38, { bg: 0x01000000 });
	makeImage(zoneCancelBtn, 0, 0, 120, 38, { tex: AT('btn_bg') });
	makeText(zoneCancelBtn, 0, 8, 120, 20, '取消', 3, 0xfff8f0dc, 1);

	// ============================================================================
	// 8b. Dedicated Projectors for Special Modes: Chess / Tafang Grid, Stone Battlefield, Connect Lobby
	// ============================================================================
	// --- (A) Plan A Chess (战棋 8×5 沙盘) & Tafang (塔防 9×11 古道防线) Open Translucent Battlefield + Left Resolving Dock + Right Context Panel ---
	// NOTE: `clip: 1` is intentionally omitted on the 108 grid cells so Vita2D/Vulkan avoids 200+ stencil passes/frame (60 FPS locked!).
	var chessBoardActive = false;
	var lastChessCols = 0, lastChessRows = 0, lastChessMode = '';
	var CHESS_CELL_CAP = 108;
	var chessBoardBox = makeBox(stage, 0, 0, 960, 544, {
		bg: 0x00000000, hidden: true, zIndex: 13, hitPass: 1
	});
	var chessBoardObj = { id: chessBoardBox, _vis: 0 };

	// 1. Left Dedicated「出牌结算区」Dock (`x=14..162, y=68..344`, 100% unobstructed played/resolving card zone!)
	var chessPlayDock = makeBox(chessBoardBox, 14, 68, 148, 276, {
		bg: 0x8a14100c, radius: 10, borderColor: 0x82c49e58, borderWidth: 1, hitPass: 1
	});
	makeText(chessPlayDock, 0, 6, 148, 16, '出牌结算区', 6, 0xfff4d484, 1);
	makeBox(chessPlayDock, 10, 26, 64, 1, { gradFrom: 0x00e2ba68, gradTo: 0x96e2ba68, gradDir: 3, hitPass: 1 });
	makeBox(chessPlayDock, 74, 26, 64, 1, { gradFrom: 0x96e2ba68, gradTo: 0x00e2ba68, gradDir: 3, hitPass: 1 });

	// 2. Top Slim Tactical Header Bar (Chess mode: `x=176..792, y=6..28`; hidden in Tafang so 9×11 gets full vertical height!)
	var chessTopBar = makeBox(chessBoardBox, 176, 6, 616, 22, {
		bg: 0x9b181410, radius: 6, borderColor: 0x7ac49e58, borderWidth: 1, hitPass: 1
	});
	var chessTopBarObj = { id: chessTopBar, _vis: 1 };
	var chessHeadT = makeText(chessTopBar, 12, 3, 376, 16, '战棋沙盘 · 8×5 战术网格', 0, 0xffffedc2, 0);
	var chessStatT = makeText(chessTopBar, 392, 3, 212, 16, '', 0, 0xff8ed6ff, 2);

	// 3. Open Translucent Grid Sandbox Frame (Chess: `176,34,616,280`; Tafang: `180,8,608,306`)
	var chessGridBg = makeBox(chessBoardBox, 176, 34, 616, 280, {
		bg: 0x6c14110d, radius: 10, borderColor: 0x82c49e58, borderWidth: 1, hitPass: 1
	});
	var chessGridBgObj = { id: chessGridBg, _vis: 1, _x: 176, _y: 34, _w: 616, _h: 280 };

	var chessCells = [];
	var hitToChessCell = Object.create(null);
	for (var cci = 0; cci < CHESS_CELL_CAP; cci++) {
		var cellB = makeBox(chessBoardBox, 182, 41, 72, 50, {
			bg: 0x54261f16, radius: 4, borderColor: 0x429c8256, borderWidth: 1, hidden: true
		});
		var cellPort = makeImage(cellB, 2, 2, 68, 46, { hidden: true });
		var cellDot  = makeBox(cellB, 31, 20, 10, 10, { bg: 0xff82e4ff, radius: 5, hidden: true, hitPass: 1 });
		var cellNameBg = makeBox(cellB, 2, 34, 68, 14, { bg: 0xba100d0a, radius: 2, hidden: true, hitPass: 1 });
		var cellNameT  = makeText(cellNameBg, 4, 0, 60, 14, '', 6, 0xfffff4e0, 0);
		var cellLbl  = makeText(cellB, 2, 16, 68, 16, '', 6, 0xff9a907e, 1);
		var cellHpB  = makeBox(cellB, 53, 2, 17, 17, { bg: 0xee1e7442, radius: 9, borderColor: 0xffe4d8c0, borderWidth: 1, hidden: true, hitPass: 1 });
		var cellHpT  = makeText(cellHpB, 0, 1, 17, 15, '', 6, 0xffffffff, 1);
		chessCells.push({
			id: cellB, _vis: 0, _x: 182, _y: 41, _w: 72, _h: 50, _bg: 0x54261f16, _bc: 0x429c8256, _bw: 1,
			portImg: cellPort,
			dotObj: { id: cellDot, _vis: 0, _x: 31, _y: 20 },
			nameBg: { id: cellNameBg, _vis: 0, _x: 2, _y: 34, _w: 68, _h: 14, t: cellNameT },
			lblT: cellLbl,
			hpObj: { id: cellHpB, _vis: 0, _x: 53, _y: 2, _w: 17, _h: 17, _bg: 0xee1e7442, _bc: 0xffe4d8c0, _bw: 1, t: cellHpT },
			posIdx: cci, player: null, moveNode: null, placeNode: null, obsNode: null
		});
		hitToChessCell[cellB] = cci;
	}

	// 4. Right Tactical Context & Legend Panel (`x=804..952, y=94..332`: clean margin below `AI托管` y=84 and above `出牌阶段` y=350!)
	var chessRightPanel = makeBox(chessBoardBox, 804, 94, 148, 238, {
		bg: 0x8a14100c, radius: 10, borderColor: 0x82c49e58, borderWidth: 1, hitPass: 1
	});
	// 4a. Chess Mode Sub-Pane: Focused Unit Card + 棋盘图例
	var chessRightChess = makeBox(chessRightPanel, 0, 0, 148, 238, { bg: 0x00000000, hitPass: 1 });
	var chessRightChessObj = { id: chessRightChess, _vis: 1 };
	makeText(chessRightChess, 0, 7, 148, 16, '当前焦点单位', 6, 0xfff4d484, 1);
	makeBox(chessRightChess, 10, 26, 64, 1, { gradFrom: 0x00e2ba68, gradTo: 0x96e2ba68, gradDir: 3, hitPass: 1 });
	makeBox(chessRightChess, 74, 26, 64, 1, { gradFrom: 0x96e2ba68, gradTo: 0x00e2ba68, gradDir: 3, hitPass: 1 });
	var chessFocusFrame = makeBox(chessRightChess, 10, 34, 48, 48, { bg: 0xcc1a1612, radius: 6, borderColor: 0xffe8c26e, borderWidth: 1, hitPass: 1 });
	var chessFocusFrameObj = { id: chessFocusFrame, _bc: 0xffe8c26e, _bw: 1 };
	var chessFocusPort = makeImage(chessFocusFrame, 1, 1, 46, 46, { hidden: true });
	var chessFocusNameT = makeText(chessRightChess, 64, 35, 78, 17, '', 5, 0xfffff4dc, 0);
	var chessFocusCampT = makeText(chessRightChess, 64, 53, 78, 14, '', 6, 0xff78e49c, 0);
	var chessFocusHpT   = makeText(chessRightChess, 64, 68, 78, 14, '', 6, 0xffd8cebc, 0);
	var chessFocusMetaT = makeText(chessRightChess, 6, 88, 136, 15, '', 6, 0xff8ed6ff, 1);
	makeBox(chessRightChess, 10, 109, 64, 1, { gradFrom: 0x00e2ba68, gradTo: 0x76e2ba68, gradDir: 3, hitPass: 1 });
	makeBox(chessRightChess, 74, 109, 64, 1, { gradFrom: 0x76e2ba68, gradTo: 0x00e2ba68, gradDir: 3, hitPass: 1 });
	makeText(chessRightChess, 0, 116, 148, 16, '棋盘图例', 6, 0xfff4d484, 1);
	var CHESS_LEGEND = [
		{ bg: 0xff52dc88, bc: 0x88ffffff, lbl: '友军将领' },
		{ bg: 0xffe8584c, bc: 0x88ffffff, lbl: '敌军将领' },
		{ bg: 0xff62d4ff, bc: 0x88ffffff, lbl: '可移动 / 攻击格' },
		{ bg: 0xee24201a, bc: 0xaa8c7e64, lbl: '石障（阻挡通行）' }
	];
	for (var cli = 0; cli < CHESS_LEGEND.length; cli++) {
		makeBox(chessRightChess, 14, 140 + cli * 22, 12, 12, { bg: CHESS_LEGEND[cli].bg, radius: 3, borderColor: CHESS_LEGEND[cli].bc, borderWidth: 1, hitPass: 1 });
		makeText(chessRightChess, 32, 139 + cli * 22, 110, 15, CHESS_LEGEND[cli].lbl, 6, 0xffd8cebc, 0);
	}

	// 4b. Tafang Mode Sub-Pane: 塔防战况 + 防线图例
	var chessRightTafang = makeBox(chessRightPanel, 0, 0, 148, 238, { bg: 0x00000000, hidden: true, hitPass: 1 });
	var chessRightTafangObj = { id: chessRightTafang, _vis: 0 };
	var tafangRightTitleT = makeText(chessRightTafang, 0, 7, 148, 16, '塔防战况 · 9×11', 6, 0xfff4d484, 1);
	makeBox(chessRightTafang, 10, 26, 64, 1, { gradFrom: 0x00e2ba68, gradTo: 0x96e2ba68, gradDir: 3, hitPass: 1 });
	makeBox(chessRightTafang, 74, 26, 64, 1, { gradFrom: 0x96e2ba68, gradTo: 0x00e2ba68, gradDir: 3, hitPass: 1 });
	makeText(chessRightTafang, 10, 35, 58, 15, '当前波次', 6, 0xffb8aa90, 0);
	var tafangWaveT  = makeText(chessRightTafang, 66, 35, 72, 15, '第 1 / 10 轮', 6, 0xfffff0c8, 2);
	makeText(chessRightTafang, 10, 54, 58, 15, '友军守将', 6, 0xffb8aa90, 0);
	var tafangAllyT  = makeText(chessRightTafang, 66, 54, 72, 15, '0 名在场', 6, 0xff78e49c, 2);
	makeText(chessRightTafang, 10, 73, 58, 15, '入侵敌军', 6, 0xffb8aa90, 0);
	var tafangEnemyT = makeText(chessRightTafang, 66, 73, 72, 15, '0 名逼近', 6, 0xffff8e7c, 2);
	makeText(chessRightTafang, 10, 92, 54, 15, '防守目标', 6, 0xffb8aa90, 0);
	var tafangGoalT  = makeText(chessRightTafang, 62, 92, 76, 15, '阻止越过底线', 6, 0xffd8cebc, 2);
	makeBox(chessRightTafang, 10, 113, 64, 1, { gradFrom: 0x00e2ba68, gradTo: 0x76e2ba68, gradDir: 3, hitPass: 1 });
	makeBox(chessRightTafang, 74, 113, 64, 1, { gradFrom: 0x76e2ba68, gradTo: 0x00e2ba68, gradDir: 3, hitPass: 1 });
	makeText(chessRightTafang, 0, 120, 148, 16, '防线图例', 6, 0xfff4d484, 1);
	var TAFANG_LEGEND = [
		{ bg: 0xee8a6e44, bc: 0xbbcfb07a, lbl: '敌军行军古道' },
		{ bg: 0xee1c1814, bc: 0xaa7c6d56, lbl: '玄石城墙（不可行）' },
		{ bg: 0xff52dc88, bc: 0x88ffffff, lbl: '己方守将 / 机关' },
		{ bg: 0xff62d4ff, bc: 0x88ffffff, lbl: '高亮可部署格' }
	];
	for (var tli = 0; tli < TAFANG_LEGEND.length; tli++) {
		makeBox(chessRightTafang, 12, 142 + tli * 22, 12, 12, { bg: TAFANG_LEGEND[tli].bg, radius: 3, borderColor: TAFANG_LEGEND[tli].bc, borderWidth: 1, hitPass: 1 });
		makeText(chessRightTafang, 30, 141 + tli * 22, 112, 15, TAFANG_LEGEND[tli].lbl, 6, 0xffd8cebc, 0);
	}

	// --- (B) Plan A Stone (炉石) Open Guofeng Dual-Line Battlefield + Left Resolving Dock + Right Dual Rage Pillars ---
	var stoneBoardActive = false;
	var STONE_SIDE_CAP = 8;
	var stoneManaRem = 0, stoneManaMax = 0;
	var stoneBoardBox = makeBox(stage, 0, 0, 960, 544, {
		bg: 0x00000000, hidden: true, zIndex: 13, hitPass: 1
	});
	var stoneBoardObj = { id: stoneBoardBox, _vis: 0 };

	// 1. Left Dedicated Played / Resolving Card Dock (`x=14..162, y=68..344`, zero overlap with minions or promptBar!)
	var stonePlayDock = makeBox(stoneBoardBox, 14, 68, 148, 276, {
		bg: 0x8a14100c, radius: 10, borderColor: 0x82c49e58, borderWidth: 1, hitPass: 1
	});
	makeText(stonePlayDock, 0, 6, 148, 16, '出牌结算区', 6, 0xfff4d484, 1);
	makeBox(stonePlayDock, 10, 26, 64, 1, { gradFrom: 0x00e2ba68, gradTo: 0x96e2ba68, gradDir: 3, hitPass: 1 });
	makeBox(stonePlayDock, 74, 26, 64, 1, { gradFrom: 0x96e2ba68, gradTo: 0x00e2ba68, gradDir: 3, hitPass: 1 });

	// 2. Top Slim Enemy Status Bar (`x=178..792, y=6..28`)
	var stoneEnemyBar = makeBox(stoneBoardBox, 178, 6, 614, 22, {
		bg: 0x9b1c1210, radius: 6, borderColor: 0x78d2765c, borderWidth: 1, hitPass: 1
	});
	var stoneEnemyHeadT = makeText(stoneEnemyBar, 12, 3, 340, 16, '敌方阵营 · 随从战场', 1, 0xffffac9a, 0);
	var stoneEnemyStatT = makeText(stoneEnemyBar, 360, 3, 242, 16, '法力 0/0 · 怒气 0%', 6, 0xff98d6ff, 2);

	// 3. Feathered Gold Midline + VS Emblem (`y=156`)
	makeBox(stoneBoardBox, 196, 156, 275, 2, { gradFrom: 0x00ecc46c, gradTo: 0xb9ecc46c, gradDir: 3, hitPass: 1 });
	makeBox(stoneBoardBox, 499, 156, 275, 2, { gradFrom: 0xb9ecc46c, gradTo: 0x00ecc46c, gradDir: 3, hitPass: 1 });
	var stoneVsBox = makeBox(stoneBoardBox, 471, 148, 28, 18, {
		bg: 0xd81c1610, radius: 5, borderColor: 0xd2e8c06a, borderWidth: 1, hitPass: 1
	});
	makeText(stoneVsBox, 0, 1, 28, 16, 'VS', 6, 0xffffe8a2, 1);

	// 4. Sleek Translucent Mana Crystal Dock (`x=196..774, y=288..314`; 10 faceted sapphire crystals drawn in emitFxOverlay!)
	var stoneManaDock = makeBox(stoneBoardBox, 196, 288, 578, 26, {
		bg: 0xaf16120e, radius: 8, borderColor: 0x91c4a058, borderWidth: 1, hitPass: 1
	});
	makeText(stoneManaDock, 14, 5, 100, 16, '己方法力水晶', 1, 0xff94daff, 0);
	var stoneFriendManaT = makeText(stoneManaDock, 414, 5, 150, 16, '0 / 0 · 怒气 0%', 1, 0xffffecac, 2);

	// 5. Right Dual Vertical Rage Pillars (`x=816` Enemy Crimson, `x=852` Friendly Azure, `y=120..296`)
	makeText(stoneBoardBox, 804, 102, 40, 14, '敌怒', 6, 0xffffa894, 1);
	var stoneEnemyRageTrack = makeBox(stoneBoardBox, 816, 120, 16, 176, {
		bg: 0xc3120e0c, radius: 8, borderColor: 0x96bc9856, borderWidth: 1, hitPass: 1, clip: 1
	});
	var stoneEnemyRageFill = {
		id: makeBox(stoneEnemyRageTrack, 3, 169, 10, 4, { bg: 0xebdc3e2e, radius: 5, borderColor: 0xc8ffa662, borderWidth: 1, hidden: true, hitPass: 1 }),
		_vis: 0, _x: 3, _y: 169, _w: 10, _h: 4
	};
	var stoneEnemyRagePctT = makeText(stoneBoardBox, 804, 300, 40, 14, '0%', 6, 0xfff8ecd0, 1);

	makeText(stoneBoardBox, 840, 102, 40, 14, '己怒', 6, 0xff8edcff, 1);
	var stoneFriendRageTrack = makeBox(stoneBoardBox, 852, 120, 16, 176, {
		bg: 0xc3120e0c, radius: 8, borderColor: 0x96bc9856, borderWidth: 1, hitPass: 1, clip: 1
	});
	var stoneFriendRageFill = {
		id: makeBox(stoneFriendRageTrack, 3, 169, 10, 4, { bg: 0xeb34a8f6, radius: 5, borderColor: 0xc8a2e8ff, borderWidth: 1, hidden: true, hitPass: 1 }),
		_vis: 0, _x: 3, _y: 169, _w: 10, _h: 4
	};
	var stoneFriendRagePctT = makeText(stoneBoardBox, 840, 300, 40, 14, '0%', 6, 0xfff8ecd0, 1);

	// 6. Dual-Row Guofeng Minion Cards (up to 8 per side, auto-scaled for 7-8 minions, circular Act & HP medallions!)
	var stoneMinions = [[], []]; // [0] = enemy row, [1] = friendly row
	var hitToStoneMinion = Object.create(null);
	for (var sr = 0; sr < 2; sr++) {
		for (var sc = 0; sc < STONE_SIDE_CAP; sc++) {
			var smx = 184 + sc * 76, smy = sr === 0 ? 34 : 166;
			var smb = makeBox(stoneBoardBox, smx, smy, 92, 114, {
				bg: 0xdd181614, radius: 6, borderColor: sr === 0 ? 0xdce45848 : 0xdc58c0ff, borderWidth: 1, hidden: true
			});
			var smGlow = makeImage(smb, -7, -7, 106, 128, { hidden: true, tex: AT(sr === 0 ? 'glow_orange' : 'glow_blue') });
			var smPort = makeImage(smb, 16, 2, 74, 110, { hidden: true });
			var smFrame = makeImage(smb, 0, 0, 92, 114, { tex: AT('camp_qun') });
			var smName = makeText(smb, 1, 17, 16, 66, '', 6, 0xfff8f2e4, 1);
			var smActB = makeBox(smb, 3, 89, 22, 22, { bg: 0xf21258a8, radius: 11, borderColor: 0xff8edaff, borderWidth: 1.5, hitPass: 1 });
			var smActT = makeText(smActB, 0, 3, 22, 16, '0', 1, 0xffffffff, 1);
			var smHpB  = makeBox(smb, 67, 89, 22, 22, { bg: 0xf2b0241e, radius: 11, borderColor: 0xffffbc78, borderWidth: 1.5, hitPass: 1 });
			var smHpT  = makeText(smHpB, 0, 3, 22, 16, '0', 1, 0xffffffff, 1);
			stoneMinions[sr].push({
				id: smb, _vis: 0, _x: smx, _y: smy, _w: 92, _h: 114, _bc: sr === 0 ? 0xdce45848 : 0xdc58c0ff, _bw: 1,
				glow: smGlow, portImg: smPort, frameImg: smFrame, nameT: smName,
				hpBoxObj: { id: smHpB, _x: 67, _y: 89 }, actT: smActT, hpT: smHpT, player: null
			});
			hitToStoneMinion[smb] = { r: sr, c: sc };
		}
	}

	// --- (C) Connect (联机大厅) Native RFC 6455 WebSocket + SceImeDialog + Host Room Controls ---
	var connectLobbyActive = false;
	var imeTarget = ''; /* '' | 'connect_ip' | 'connect_nick' */
	var connectBox = makeBox(stage, 156, 82, 648, 380, {
		bg: 0xf41a1510, radius: 14, borderColor: 0xbbcaa058, borderWidth: 1, hidden: true, zIndex: 22
	});
	var connectBoxObj = { id: connectBox, _vis: 0 };
	makeText(connectBox, 20, 14, 608, 26, '无名杀联机大厅 · 原生 WebSocket (SceNet)', 3, 0xfffff0c8, 1);
	makeBox(connectBox, 20, 44, 608, 1, { bg: 0x66b49048, hitPass: 1 });
	var connectStatusT = makeText(connectBox, 28, 55, 404, 22, '输入联机地址', 2, 0xfff4d280, 0);
	var connectNickBtn = makeBox(connectBox, 442, 52, 178, 26, {
		bg: 0xee2a2118, radius: 6, borderColor: 0x99caa058, borderWidth: 1
	});
	var connectNickT = makeText(connectNickBtn, 6, 4, 166, 18, '昵称: 无名玩家', 6, 0xfff2e4c4, 1);

	/* Clickable server address input bar + explicit SceImeDialog virtual keyboard button */
	var connectAddrWrap = makeBox(connectBox, 28, 86, 476, 38, {
		bg: 0xd8241d17, radius: 10, borderColor: 0xccedc668, borderWidth: 1
	});
	var connectAddrT = makeText(connectAddrWrap, 12, 8, 452, 22, '127.0.0.1:8080', 2, 0xfffff6dc, 0);
	var connectImeBtn = makeBox(connectBox, 512, 86, 108, 38, {
		bg: 0xf03d2c19, radius: 8, borderColor: 0xdde0ba68, borderWidth: 1
	});
	makeText(connectImeBtn, 0, 9, 108, 20, '键盘输入', 1, 0xfffff0c8, 1);

	var CONNECT_PRESETS = [
		{ label: '本机测试 127.0.0.1:8080', ip: '127.0.0.1:8080' },
		{ label: '局域网 192.168.1.100:8080', ip: '192.168.1.100:8080' },
		{ label: '局域网 192.168.0.100:8080', ip: '192.168.0.100:8080' },
		{ label: '官方默认大厅', ip: '' }
	];
	var connectPresetBtns = [];
	var hitToConnectPreset = Object.create(null);
	for (var cpi = 0; cpi < CONNECT_PRESETS.length; cpi++) {
		var cpCol = cpi % 2, cpRow = (cpi / 2) | 0;
		var cpb = makeBox(connectBox, 28 + cpCol * 302, 136 + cpRow * 36, 290, 28, { bg: 0x01000000 });
		makeImage(cpb, 0, 0, 290, 28, { tex: AT('btn_bg') });
		makeText(cpb, 6, 5, 278, 18, CONNECT_PRESETS[cpi].label, 0, 0xfff6ead0, 1);
		connectPresetBtns.push({ id: cpb, preset: CONNECT_PRESETS[cpi] });
		hitToConnectPreset[cpb] = cpi;
	}

	/* Live Host / Connected Room Controls (房主配置 / 准备 / 开始对局 / 踢人) */
	var connectRoomRow = makeBox(connectBox, 28, 214, 592, 34, {
		bg: 0xaa201a14, radius: 8, borderColor: 0x77b49658, borderWidth: 1, hidden: true
	});
	var connectRoomRowObj = { id: connectRoomRow, _vis: 0 };
	var connectCfgBtn   = makeBox(connectRoomRow, 8,   4, 136, 26, { bg: 0xee33281d, radius: 6, borderColor: 0xaacaa058, borderWidth: 1 });
	makeText(connectCfgBtn,   0, 4, 136, 18, '房主模式配置', 6, 0xffffecbc, 1);
	var connectReadyBtn = makeBox(connectRoomRow, 154, 4, 136, 26, { bg: 0xee243c24, radius: 6, borderColor: 0xaa86d878, borderWidth: 1 });
	makeText(connectReadyBtn, 0, 4, 136, 18, '准备 / 取消', 6, 0xffd8ffd8, 1);
	var connectStartBtn = makeBox(connectRoomRow, 300, 4, 136, 26, { bg: 0xee4c3416, radius: 6, borderColor: 0xddedc668, borderWidth: 1 });
	makeText(connectStartBtn, 0, 4, 136, 18, '开始联机对局', 6, 0xfffff4cc, 1);
	var connectKickBtn  = makeBox(connectRoomRow, 446, 4, 136, 26, { bg: 0xee4c1e1c, radius: 6, borderColor: 0xaae87868, borderWidth: 1 });
	makeText(connectKickBtn,  0, 4, 136, 18, '请离末位玩家', 6, 0xffffdcd4, 1);

	var connectGoBtn = makeBox(connectBox, 152, 264, 162, 42, { bg: 0x01000000 });
	makeImage(connectGoBtn, 0, 0, 162, 42, { tex: AT('btn_primary') });
	makeText(connectGoBtn, 0, 9, 162, 22, '连接服务器', 3, 0xffffffff, 1);
	var connectBackBtn = makeBox(connectBox, 334, 265, 162, 40, { bg: 0x01000000 });
	makeImage(connectBackBtn, 0, 0, 162, 40, { tex: AT('btn_bg') });
	makeText(connectBackBtn, 0, 9, 162, 20, '返回模式封面', 2, 0xfff8f0dc, 1);
	makeText(connectBox, 24, 326, 600, 18, '点击地址栏或「键盘输入」呼出 PS Vita 原生系统虚拟键盘（SceImeDialog），支持异步 DNS 解析', 6, 0xffb6becc, 1);
	makeText(connectBox, 24, 348, 600, 16, '提示：使用 ws://IP:端口 连接局域网或公网无名杀服务器；进房后自动解锁房主配置与准备按钮', 6, 0xff98a2b2, 1);

	// --- (D) Plan A Brawl (乱斗模式 · 特色场景大厅) Split-Pane Paginated Modal (`x=96..864, y=44..500, radius: 12`) ---
	var brawlLobbyActive = false;
	var BRAWL_PAGE_SIZE = 6;
	var brawlPage = 0;
	var _brawlList = [];
	var brawlStartDomNode = null;
	var BRAWL_META = {
		huanhuazhizhan:     { hero: 'zuoci',        tag: '灵力构筑', sub: '官方经典乱斗 · 独立规则剧本' },
		new_huanhuazhizhan: { hero: 'yuji',         tag: '副将演武', sub: '伤害随机获将 · 多技能构筑' },
		duzhansanguo:       { hero: 'jiaxu',        tag: '毒牌混战', sub: '牌堆注入毒牌 · 步步惊心' },
		daozhiyueying:      { hero: 'huangyueying', tag: '锦囊翻倍', sub: '普通锦囊双倍 · 智谋对决' },
		weiwoduzun:         { hero: 'lvbu',         tag: '战神印记', sub: '杀量暴增 · 夺印称雄' },
		tongxingzhizheng:   { hero: 'caocao',       tag: '宗族齐心', sub: '同姓武将联军 · 阵营对抗' },
		tongqueduopao:      { hero: 'caocao',       tag: '名将夺袍', sub: '曹操领衔 · 良驹神弓争锋' },
		tongjiangmoshi:     { hero: 'shen_lvbu',    tag: '全员同将', sub: '镜像对决 · 极致操作博弈' },
		jiazuzhizheng:      { hero: 'sunquan',      tag: '势力觉醒', sub: '同势力编队 · 专属阵营技能' },
		baiyidujiang:       { hero: 'lvmeng',       tag: '暗将奇袭', sub: '明暗双将切换 · 奇谋制胜' },
		qianlidanji:        { hero: 'guanyu',       tag: '单挑试炼', sub: '过五关斩六将 · 挑战纪录' },
		liangjunduilei:     { hero: 'zhugeliang',   tag: '经典战役', sub: '还原历史名战 · 特定配将' }
	};
	var brawlBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x92060504, hidden: true, zIndex: 24 });
	var brawlBackdropObj = { id: brawlBackdrop, _vis: 0 };
	var brawlPanel = makeBox(brawlBackdrop, 96, 44, 768, 456, {
		bg: 0xf41a1510, radius: 12, borderColor: 0xcccaa058, borderWidth: 1, zIndex: 25
	});
	var brawlPanelBoxObj = { id: brawlPanel, _bg: 0xf41a1510, _bc: 0xcccaa058, _bw: 1 };
	makeText(brawlPanel, 24, 12, 390, 26, '乱斗模式 · 特色场景大厅', 3, 0xfffff0c8, 0);
	var brawlHeaderStatT = makeText(brawlPanel, 430, 17, 314, 18, '共 12 个官方乱斗场景  ·  第 1 / 2 页', 5, 0xffb8aa90, 2);
	makeBox(brawlPanel, 260, 54, 1, 332, { bg: 0x55caa058, hitPass: 1 });

	// Left 6-Row Paginated Scenario List
	var brawlRows = [];
	var hitToBrawlRow = Object.create(null);
	for (var bri = 0; bri < BRAWL_PAGE_SIZE; bri++) {
		var brb = makeBox(brawlPanel, 20, 54 + bri * 50, 228, 42, {
			bg: 0xee241d17, radius: 8, borderColor: 0x66b49658, borderWidth: 1, hidden: true
		});
		var brPill = makeBox(brb, 10, 10, 40, 22, {
			bg: 0xdd7c261d, radius: 4, borderColor: 0xdddf7860, borderWidth: 1, hitPass: 1
		});
		var brPillT = makeText(brPill, 0, 4, 40, 15, '身份', 5, 0xffffdcd0, 1);
		var brNameT = makeText(brb, 60, 12, 158, 20, '', 0, 0xffdfd2bc, 0);
		brawlRows.push({
			id: brb, _vis: 0, _bg: 0xee241d17, _bc: 0x66b49658, _bw: 1,
			pill: { id: brPill, _bg: 0xdd7c261d, _bc: 0xdddf7860, _bw: 1, t: brPillT },
			nameT: brNameT, domNode: null, sceneKey: ''
		});
		hitToBrawlRow[brb] = bri;
	}
	var brawlPrevBtn = makeBox(brawlPanel, 20, 356, 82, 28, { bg: 0x01000000 });
	makeImage(brawlPrevBtn, 0, 0, 82, 28, { tex: AT('btn_bg') });
	var brawlPrevT = makeText(brawlPrevBtn, 0, 5, 82, 18, '< 上页', 0, 0xfff5e8cc, 1);
	var brawlPageT = makeText(brawlPanel, 104, 361, 60, 18, '1 / 2', 5, 0xffc8bca4, 1);
	var brawlNextBtn = makeBox(brawlPanel, 166, 356, 82, 28, { bg: 0x01000000 });
	makeImage(brawlNextBtn, 0, 0, 82, 28, { tex: AT('btn_bg') });
	var brawlNextT = makeText(brawlNextBtn, 0, 5, 82, 18, '下页 >', 0, 0xfff5e8cc, 1);

	// Right Scenario Preview Card: Wide Hero Banner + Tags + Xinwei Title + Rules Card
	var brawlHeroCard = makeBox(brawlPanel, 274, 54, 474, 144, {
		bg: 0xee211b15, radius: 10, borderColor: 0x88b49658, borderWidth: 1, hitPass: 1
	});
	var brawlHeroArtBox = makeBox(brawlHeroCard, 5, 5, 194, 134, {
		bg: 0xff16120e, radius: 8, borderColor: 0xaa9c8048, borderWidth: 1, clip: 1, hitPass: 1
	});
	var brawlHeroImg = makeImage(brawlHeroArtBox, 0, 0, 194, 134, { hidden: true });
	var brawlModePill = makeBox(brawlHeroCard, 214, 16, 86, 24, {
		bg: 0xdd7c261d, radius: 5, borderColor: 0xdddf7860, borderWidth: 1, hitPass: 1
	});
	var brawlModePillObj = { id: brawlModePill, _bg: 0xdd7c261d, _bc: 0xdddf7860, _bw: 1 };
	var brawlModePillT = makeText(brawlModePill, 0, 4, 86, 16, '身份乱斗', 5, 0xffffe0d4, 1);
	var brawlTagPill = makeBox(brawlHeroCard, 308, 16, 94, 24, {
		bg: 0xee33281d, radius: 5, borderColor: 0xaa9c8254, borderWidth: 1, hitPass: 1
	});
	var brawlTagPillT = makeText(brawlTagPill, 0, 4, 94, 16, '特色规则', 5, 0xffe8d8b8, 1);
	var brawlTitleT = makeText(brawlHeroCard, 214, 54, 248, 32, '幻化之战', 4, 0xfffff2cc, 0);
	var brawlSubT   = makeText(brawlHeroCard, 214, 98, 248, 20, '官方经典乱斗  ·  独立规则剧本', 5, 0xffb8aa90, 0);

	var brawlRuleCard = makeBox(brawlPanel, 274, 210, 474, 176, {
		bg: 0xee201a14, radius: 10, borderColor: 0x77b49658, borderWidth: 1, hitPass: 1
	});
	makeText(brawlRuleCard, 18, 12, 220, 18, '玩法规则说明', 0, 0xffe8c26e, 0);
	var brawlBullets = [];
	for (var bbi = 0; bbi < 4; bbi++) {
		var bbDot = makeBox(brawlRuleCard, 18, 44 + bbi * 34, 8, 8, { bg: 0xffedc668, radius: 4, hidden: true, hitPass: 1 });
		var bbTxt = makeText(brawlRuleCard, 34, 40 + bbi * 34, 424, 34, '', 0, 0xffe8dec8, 0);
		brawlBullets.push({ dot: { id: bbDot, _vis: 0, _x: 18, _y: 44 + bbi * 34 }, t: bbTxt });
	}

	// Dedicated Bottom Action Bar (Vita Hints + `○ 返回` + `× 开始乱斗`, ZERO collision!)
	var brawlFootHints = makeBox(brawlPanel, 20, 408, 420, 26, { bg: 0x00000000, hitPass: 1 });
	makeImage(brawlFootHints, 0, 3, 20, 20, { tex: AT('ico_dpad') });
	makeText(brawlFootHints, 26, 5, 68, 18, '切换场景', 5, 0xffc6baa4, 0);
	makeImage(brawlFootHints, 106, 4, 22, 18, { tex: AT('ico_l') });
	makeImage(brawlFootHints, 132, 4, 22, 18, { tex: AT('ico_r') });
	makeText(brawlFootHints, 160, 5, 48, 18, '翻页', 5, 0xffc6baa4, 0);

	var brawlBackBtn = makeBox(brawlPanel, 514, 402, 92, 34, {
		bg: 0xf03d2c19, radius: 8, borderColor: 0xdde0ba68, borderWidth: 1
	});
	makeImage(brawlBackBtn, 14, 9, 16, 16, { tex: AT('ico_circle') });
	makeText(brawlBackBtn, 34, 7, 46, 20, '返回', 2, 0xfffff4d8, 1);

	var brawlGoBtn = makeBox(brawlPanel, 618, 400, 130, 38, { bg: 0x01000000 });
	makeImage(brawlGoBtn, 0, 0, 130, 38, { tex: AT('btn_primary') });
	makeImage(brawlGoBtn, 19, 11, 16, 16, { tex: AT('ico_cross') });
	makeText(brawlGoBtn, 37, 8, 80, 22, '开始乱斗', 2, 0xffffffff, 1);

	// ============================================================================
	// 9. Dark-Gold Character Inspector (`04_inspector.png`), 2-Tab Deck Monitor (`08_deck_monitor.png`),
	//    Battle Log Drawer (`05_battle_log.png`), Victory Overlay, & Sleek 6-Tab Menu (`09_game_menu.png`)
	// ============================================================================
	// --- 9a. 武将详情资料 (`04_inspector.png`) ---
	var inspectOpen = false;
	var inspectPlayerIdx = 0;
	var inspectCharId = '';
	var inspCurrentCharId = '';
	var inspectReturnToMenu = false;
	var inspSkillPage = 0;
	var inspCurrentSkillId = '';
	var inspCurrentPlayer = null;

	var inspBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x99060504, hidden: true, zIndex: 44 });
	var inspectPanel = makeBox(inspBackdrop, 96, 38, 768, 468, {
		bg: 0xf41a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, zIndex: 45
	});
	var inspectPanelBoxObj = { id: inspectPanel, _bg: 0xf41a1510, _bc: 0xbbcaa058, _bw: 1 };
	var inspectPanelObj = { id: inspBackdrop, _vis: 0 };
	makeText(inspectPanel, 20, 10, 728, 26, '武将详情资料', 3, 0xfff8ecd0, 1);
	makeBox(inspectPanel, 20, 42, 728, 1, { bg: 0x88b49048, hitPass: 1 });

	// Left carved `camp_*.png` general card (`142x196`) + clipped stats card below
	var inspCardWrap = makeBox(inspectPanel, 26, 62, 142, 196, { bg: 0x00000000, hitPass: 1 });
	var inspPortImg  = makeImage(inspCardWrap, 25, 3, 114, 190, { hidden: true });
	var inspFrameImg = makeImage(inspCardWrap, 0, 0, 142, 196, { tex: AT('camp_shu') });
	var inspRarImg   = makeImage(inspCardWrap, 104, 160, 34, 30, { tex: AT('rarity_epic') });
	var inspVertNameT = makeText(inspCardWrap, 2, 26, 22, 92, '', 6, 0xfff8f4e8, 1);
	var inspHpImgs = [];
	for (var ihi = 0; ihi < 5; ihi++) {
		inspHpImgs.push(makeImage(inspCardWrap, 4, 174 - ihi * 17, 16, 16, { hidden: true, tex: AT('hp_high') }));
	}
	var inspStatBox = makeBox(inspectPanel, 26, 268, 142, 130, {
		bg: 0xcc161518, radius: 4, borderColor: 0x668e784c, borderWidth: 1, hitPass: 1, clip: 1
	});
	var inspStatL1 = makeText(inspStatBox, 10, 12, 122, 20, '体力 4 / 4', 0, 0xff8ef098, 0);
	var inspStatL2 = makeText(inspStatBox, 10, 36, 122, 20, '手牌 4 张 · 存活', 0, 0xffe4dfd2, 0);
	makeBox(inspStatBox, 10, 58, 122, 1, { bg: 0x448e784c, hitPass: 1 });
	var inspStatL3 = makeText(inspStatBox, 10, 66, 122, 56, '暂无装备牌', 6, 0xffc2baa8, 0);

	// Right header: Name + Faction Pill + Rarity Pill + Harmonious Bronze-Gold Skill Voice Button
	var inspNameT = makeText(inspectPanel, 194, 62, 140, 26, '', 3, 0xffffffff, 0);
	var inspGrpPill = makeBox(inspectPanel, 336, 64, 66, 22, { bg: 0xdd96221c, radius: 11, borderColor: 0xffd86c58, borderWidth: 1, hitPass: 1 });
	var inspGrpPillObj = { id: inspGrpPill, _bg: 0xdd96221c, _bc: 0xffd86c58, _bw: 1 };
	var inspGrpT = makeText(inspGrpPill, 0, 3, 66, 17, '蜀势力', 6, 0xffffffff, 1);
	var inspRarPill = makeBox(inspectPanel, 410, 64, 56, 22, { bg: 0xaa644816, radius: 11, borderColor: 0xffe4b84c, borderWidth: 1, hitPass: 1 });
	var inspRarT = makeText(inspRarPill, 0, 3, 56, 17, '史诗', 6, 0xffffe898, 1);
	var inspSkinBtn = makeBox(inspectPanel, 470, 59, 114, 30, { bg: 0x01000000, hidden: true });
	makeImage(inspSkinBtn, 0, 0, 114, 30, { tex: AT('btn_bg') });
	makeImage(inspSkinBtn, 9, 7, 16, 16, { tex: AT('ico_square') });
	var inspSkinT = makeText(inspSkinBtn, 26, 6, 82, 18, '换肤 1/1', 6, 0xffffe898, 1);
	var inspSkinObj = { id: inspSkinBtn, _vis: 0 };
	var inspVoiceBtn = makeBox(inspectPanel, 588, 59, 154, 30, { bg: 0x01000000 });
	makeImage(inspVoiceBtn, 0, 0, 154, 30, { tex: AT('btn_bg') });
	makeImage(inspVoiceBtn, 14, 7, 16, 16, { tex: AT('ico_cross') });
	makeText(inspVoiceBtn, 32, 6, 114, 18, '试听技能语音', 0, 0xfffff0c8, 1);

	// Gold left-accent skill description card (`04_inspector.png` exact look + multi-skill paging!)
	var inspSkillBox = makeBox(inspectPanel, 194, 98, 548, 228, {
		bg: 0xcc18171c, radius: 3, borderColor: 0x668e7444, borderWidth: 1, clip: 1
	});
	makeBox(inspSkillBox, 0, 0, 3, 228, { bg: 0xffe8b448, hitPass: 1 });
	var inspSkillLines = [];
	for (var sl = 0; sl < 9; sl++) {
		inspSkillLines.push(makeText(inspSkillBox, 14, 10 + sl * 23, 520, 20, '', 0, sl % 3 === 0 ? 0xffffe8a0 : 0xffeae4d8, 0));
	}
	var inspSkillPageBtn = makeBox(inspSkillBox, 444, 198, 96, 24, { bg: 0x01000000, hidden: true });
	makeImage(inspSkillPageBtn, 0, 0, 96, 24, { tex: AT('btn_bg') });
	var inspSkillPageT = makeText(inspSkillPageBtn, 0, 4, 96, 17, '更多技能 >', 6, 0xffffe8a0, 1);
	var inspSkillPageObj = { id: inspSkillPageBtn, _vis: 0 };

	var inspCardBox = makeBox(inspectPanel, 194, 336, 548, 62, {
		bg: 0xcc16151a, radius: 3, borderColor: 0x557a6842, borderWidth: 1, hitPass: 1, clip: 1
	});
	var inspCardTitleT = makeText(inspCardBox, 12, 6, 524, 18, '', 0, 0xff9cd8ff, 0);
	var inspCardLines = [
		makeText(inspCardBox, 12, 26, 524, 16, '', 6, 0xffe0dacd, 0),
		makeText(inspCardBox, 12, 42, 524, 16, '', 6, 0xffe0dacd, 0)
	];
	// Bottom ornate close / touch prev & next buttons + Vita icon footer (keeps inspCloseBtn at x=26..168, y=412..446 for Phase 7!)
	var inspCloseBtn = makeBox(inspectPanel, 26, 412, 142, 34, { bg: 0x01000000 });
	makeImage(inspCloseBtn, 0, 0, 142, 34, { tex: AT('btn_bg') });
	makeImage(inspCloseBtn, 16, 9, 16, 16, { tex: AT('ico_circle') });
	makeText(inspCloseBtn, 34, 8, 98, 18, '关闭资料卡', 0, 0xfff8eed6, 1);
	makeImage(inspectPanel, 200, 419, 20, 20, { tex: AT('ico_circle') });
	makeImage(inspectPanel, 224, 419, 20, 20, { tex: AT('ico_triangle') });
	makeText(inspectPanel, 248, 421, 52, 18, '关闭 ·', 0, 0xffc6beb0, 0);
	makeImage(inspectPanel, 304, 419, 20, 20, { tex: AT('ico_dpad') });
	makeText(inspectPanel, 328, 421, 98, 18, '切换武将 ·', 0, 0xffc6beb0, 0);
	makeImage(inspectPanel, 428, 419, 20, 20, { tex: AT('ico_square') });
	makeText(inspectPanel, 452, 421, 90, 18, '切换皮肤', 0, 0xffffe4a0, 0);
	var inspPrevBtn = makeBox(inspectPanel, 576, 414, 78, 30, { bg: 0x01000000 });
	makeImage(inspPrevBtn, 0, 0, 78, 30, { tex: AT('btn_bg') });
	makeText(inspPrevBtn, 0, 6, 78, 18, '< 上位', 0, 0xfff5e8cc, 1);
	var inspPrevObj = { id: inspPrevBtn, _vis: 1 };
	var inspNextBtn = makeBox(inspectPanel, 664, 414, 78, 30, { bg: 0x01000000 });
	makeImage(inspNextBtn, 0, 0, 78, 30, { tex: AT('btn_bg') });
	makeText(inspNextBtn, 0, 6, 78, 18, '下位 >', 0, 0xfff5e8cc, 1);
	var inspNextObj = { id: inspNextBtn, _vis: 1 };

	// --- 9a-2. 卡牌详情资料 Modal (exact Guofeng dark-gold visual sibling of 武将详情资料 for Menu Tab 3 卡牌!) ---
	var cardInspList = [];
	var cardInspIdx = 0;
	var cardInspPackName = '';
	var cardInspPage = 0;
	var cardInspCurId = '';

	var cardInspBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x99060504, hidden: true, zIndex: 44 });
	var cardInspPanel = makeBox(cardInspBackdrop, 96, 38, 768, 468, {
		bg: 0xf41a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, zIndex: 45
	});
	var cardInspPanelObj = { id: cardInspBackdrop, _vis: 0 };
	makeText(cardInspPanel, 20, 10, 728, 26, '卡牌详情资料', 3, 0xfff8ecd0, 1);
	makeBox(cardInspPanel, 20, 42, 728, 1, { bg: 0x88b49048, hitPass: 1 });

	// Left HD card frame (`136x188`) + deck/suit stats card below (`142x138`)
	var cardInspWrap = makeBox(cardInspPanel, 29, 60, 136, 188, {
		bg: 0xff16120d, radius: 8, borderColor: 0xccd8b468, borderWidth: 1, hitPass: 1, clip: 1
	});
	var cardInspArtImg = makeImage(cardInspWrap, 4, 4, 128, 180, { hidden: true });
	var cardInspStatBox = makeBox(cardInspPanel, 26, 260, 142, 138, {
		bg: 0xcc161518, radius: 6, borderColor: 0x668e784c, borderWidth: 1, hitPass: 1, clip: 1
	});
	var cardInspStatL1 = makeText(cardInspStatBox, 10, 10, 122, 20, '类别：基本牌', 0, 0xffffe69c, 0);
	var cardInspStatL2 = makeText(cardInspStatBox, 10, 34, 122, 20, '牌堆：标准牌堆', 6, 0xffe4dfd2, 0);
	makeBox(cardInspStatBox, 10, 56, 122, 1, { bg: 0x448e784c, hitPass: 1 });
	var cardInspStatL3 = makeText(cardInspStatBox, 10, 64, 122, 66, '牌堆共 0 张', 6, 0xffd0c6b2, 0);

	// Right header: Card Name + Type Pill + Pack Pill + Card Voice Preview Button
	var cardInspNameT = makeText(cardInspPanel, 194, 62, 178, 26, '', 3, 0xffffffff, 0);
	var cardInspTypePill = makeBox(cardInspPanel, 376, 64, 74, 22, { bg: 0xdd7c3a1a, radius: 11, borderColor: 0xffe09c5c, borderWidth: 1, hitPass: 1 });
	var cardInspTypePillObj = { id: cardInspTypePill, _bg: 0xdd7c3a1a, _bc: 0xffe09c5c, _bw: 1 };
	var cardInspTypeT = makeText(cardInspTypePill, 0, 3, 74, 17, '基本牌', 6, 0xffffffff, 1);
	var cardInspPackPill = makeBox(cardInspPanel, 458, 64, 82, 22, { bg: 0xaa364860, radius: 11, borderColor: 0xff8ec0ee, borderWidth: 1, hitPass: 1 });
	var cardInspPackT = makeText(cardInspPackPill, 0, 3, 82, 17, '标准牌堆', 6, 0xffe4f4ff, 1);
	var cardInspVoiceBtn = makeBox(cardInspPanel, 588, 59, 154, 30, { bg: 0x01000000 });
	makeImage(cardInspVoiceBtn, 0, 0, 154, 30, { tex: AT('btn_bg') });
	makeImage(cardInspVoiceBtn, 14, 7, 16, 16, { tex: AT('ico_cross') });
	makeText(cardInspVoiceBtn, 32, 6, 114, 18, '试听卡牌语音', 0, 0xfffff0c8, 1);

	// Gold left-accent full effect description card (9 lines, zero truncation, auto-paginated!)
	var cardInspDescBox = makeBox(cardInspPanel, 194, 98, 548, 228, {
		bg: 0xcc18171c, radius: 4, borderColor: 0x668e7444, borderWidth: 1, clip: 1
	});
	makeBox(cardInspDescBox, 0, 0, 3, 228, { bg: 0xffe8b448, hitPass: 1 });
	var cardInspLines = [];
	for (var csl = 0; csl < 9; csl++) {
		cardInspLines.push(makeText(cardInspDescBox, 14, 10 + csl * 23, 520, 20, '', 0, csl === 0 ? 0xffffe8a0 : 0xffeae4d8, 0));
	}
	var cardInspPageBtn = makeBox(cardInspDescBox, 434, 198, 106, 24, { bg: 0x01000000, hidden: true });
	makeImage(cardInspPageBtn, 0, 0, 106, 24, { tex: AT('btn_bg') });
	var cardInspPageT = makeText(cardInspPageBtn, 0, 4, 106, 17, '第 1/2 页 >', 6, 0xffffe8a0, 1);
	var cardInspPageObj = { id: cardInspPageBtn, _vis: 0 };

	// Bottom card tags & tactical tip box
	var cardInspTipBox = makeBox(cardInspPanel, 194, 336, 548, 62, {
		bg: 0xcc16151a, radius: 4, borderColor: 0x557a6842, borderWidth: 1, hitPass: 1, clip: 1
	});
	var cardInspTipTitleT = makeText(cardInspTipBox, 12, 6, 524, 18, '', 0, 0xff9cd8ff, 0);
	var cardInspTipL1 = makeText(cardInspTipBox, 12, 26, 524, 16, '', 6, 0xffe0dacd, 0);
	var cardInspTipL2 = makeText(cardInspTipBox, 12, 42, 524, 16, '', 6, 0xffc6baa6, 0);

	// Bottom action bar: Close + Legend + Prev/Next Card
	var cardInspCloseBtn = makeBox(cardInspPanel, 26, 412, 142, 34, { bg: 0x01000000 });
	makeImage(cardInspCloseBtn, 0, 0, 142, 34, { tex: AT('btn_bg') });
	makeImage(cardInspCloseBtn, 16, 9, 16, 16, { tex: AT('ico_circle') });
	makeText(cardInspCloseBtn, 34, 8, 98, 18, '关闭资料卡', 0, 0xfff8eed6, 1);
	makeImage(cardInspPanel, 200, 419, 20, 20, { tex: AT('ico_circle') });
	makeText(cardInspPanel, 224, 421, 52, 18, '关闭 ·', 0, 0xffc6beb0, 0);
	makeImage(cardInspPanel, 278, 419, 20, 20, { tex: AT('ico_dpad') });
	makeText(cardInspPanel, 302, 421, 118, 18, '切换卡牌/翻页 ·', 0, 0xffc6beb0, 0);
	makeImage(cardInspPanel, 424, 419, 20, 20, { tex: AT('ico_cross') });
	makeText(cardInspPanel, 448, 421, 88, 18, '试听语音', 0, 0xffffe4a0, 0);
	var cardInspPrevBtn = makeBox(cardInspPanel, 576, 414, 78, 30, { bg: 0x01000000 });
	makeImage(cardInspPrevBtn, 0, 0, 78, 30, { tex: AT('btn_bg') });
	makeText(cardInspPrevBtn, 0, 6, 78, 18, '< 上张', 0, 0xfff5e8cc, 1);
	var cardInspNextBtn = makeBox(cardInspPanel, 664, 414, 78, 30, { bg: 0x01000000 });
	makeImage(cardInspNextBtn, 0, 0, 78, 30, { tex: AT('btn_bg') });
	makeText(cardInspNextBtn, 0, 6, 78, 18, '下张 >', 0, 0xfff5e8cc, 1);

	// --- 9b. Compact Left-Aligned 2-Tab 实时记牌器 (`x=8..256, y=62..248`, smooth rounded Guofeng glass + pills!) ---
	var pileOpen = false;
	var pileTab = 0; // 0 = 牌堆, 1 = 弃牌堆
	var pileBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x44050403, hidden: true, zIndex: 34 });
	var pilePanel = makeBox(pileBackdrop, 8, 62, 248, 186, {
		bg: 0xf01a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, zIndex: 35
	});
	var pilePanelBoxObj = { id: pilePanel, _bg: 0xf01a1510, _bc: 0xbbcaa058, _bw: 1 };
	var pilePanelObj = { id: pileBackdrop, _vis: 0 };
	var pileTab0Btn = makeBox(pilePanel, 7, 7, 102, 24, { bg: 0xf048341c, radius: 12, borderColor: 0xffeec464, borderWidth: 1 });
	var pileTab0Obj = { id: pileTab0Btn, _bg: 0xf048341c, _bc: 0xffeec464, _bw: 1 };
	var pileTab0T   = makeText(pileTab0Btn, 0, 4, 102, 16, '牌堆 (0)', 6, 0xfffff4d2, 1);
	var pileTab1Btn = makeBox(pilePanel, 113, 7, 102, 24, { bg: 0xcc241d17, radius: 12, borderColor: 0x77b49658, borderWidth: 1 });
	var pileTab1Obj = { id: pileTab1Btn, _bg: 0xcc241d17, _bc: 0x77b49658, _bw: 1 };
	var pileTab1T   = makeText(pileTab1Btn, 0, 4, 102, 16, '弃牌 (0)', 6, 0xffd4c6ac, 1);
	var pileCloseBtn = makeBox(pilePanel, 218, 7, 24, 24, { bg: 0xcc2c231b, radius: 12, borderColor: 0x88caa058, borderWidth: 1 });
	makeImage(pileCloseBtn, 5, 5, 14, 14, { tex: AT('ico_circle') });
	var pileCloseObj = { id: pileCloseBtn, _vis: 1 };

	var PILE_CATS = [
		{ name: '杀', col: 0xffe86858 }, { name: '闪', col: 0xff70c2ff },
		{ name: '桃', col: 0xffff8ea4 }, { name: '酒', col: 0xffd096ff },
		{ name: '无懈', col: 0xff88dcff }, { name: '锦囊', col: 0xffebd080 },
		{ name: '延时', col: 0xffd696ff }, { name: '装备', col: 0xff86ecaa }
	];
	var pileTiles = [];
	for (var pti = 0; pti < 8; pti++) {
		var pc = pti % 4, pr = (pti / 4) | 0;
		var ptb = makeBox(pilePanel, 7 + pc * 59, 36 + pr * 44, 55, 40, {
			bg: 0xb015110c, radius: 4, borderColor: 0x779c7e48, borderWidth: 1, hitPass: 1
		});
		makeText(ptb, 0, 3, 55, 14, PILE_CATS[pti].name, 6, PILE_CATS[pti].col, 1);
		var ptv = makeText(ptb, 0, 18, 55, 19, '0', 2, 0xffffffff, 1);
		pileTiles.push(ptv);
	}
	makeBox(pilePanel, 8, 126, 232, 1, { bg: 0x55b4965a, hitPass: 1 });
	var pileSuitRow = [
		makeText(pilePanel, 8,   132, 58, 18, '♠ 0', 1, 0xfff0ece0, 1),
		makeText(pilePanel, 66,  132, 58, 18, '♥ 0', 1, 0xffff5e5e, 1),
		makeText(pilePanel, 124, 132, 58, 18, '♣ 0', 1, 0xfff0ece0, 1),
		makeText(pilePanel, 182, 132, 58, 18, '♦ 0', 1, 0xffff5e5e, 1)
	];
	var pileFooterT = makeText(pilePanel, 8, 158, 174, 16, '红 0 · 黑 0 · 点外侧或', 6, 0xffd4cab6, 2);
	makeImage(pilePanel, 186, 159, 14, 14, { tex: AT('ico_circle') });
	makeText(pilePanel, 203, 158, 38, 16, '关闭', 6, 0xffd4cab6, 0);

	// --- 9c. 本局战报记录 (`05_battle_log.png` 1:1 dark-gold scrollable drawer with semantic left accent bars!) ---
	var logOpen = false;
	var logScrollOff = 0;
	var logTotalEntries = 0;
	var logDragActive = false, logDragScrollbar = false, logDragStartY = 0, logDragStartOff = 0, logDragMoved = false;
	var logBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x99060504, hidden: true, zIndex: 37 });
	var logPanel = makeBox(logBackdrop, 106, 37, 748, 470, {
		bg: 0xf41a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, zIndex: 38
	});
	var logPanelBoxObj = { id: logPanel, _bg: 0xf41a1510, _bc: 0xbbcaa058, _bw: 1 };
	var logPanelObj = { id: logBackdrop, _vis: 0 };
	makeText(logPanel, 24, 10, 700, 26, '本局战报记录', 3, 0xfff8ecd0, 1);
	var logCountT = makeText(logPanel, 610, 15, 114, 18, '共 0 条', 0, 0xffc8beaa, 2);
	makeBox(logPanel, 20, 42, 708, 1, { bg: 0x88b49048, hitPass: 1 });
	var logInnerFrame = makeBox(logPanel, 20, 50, 708, 362, {
		bg: 0x880a0a0c, radius: 4, borderColor: 0x558e7444, borderWidth: 1, hitPass: 1, clip: 1
	});
	var LOG_ROWS = 11;
	var logRows = [];
	for (var lr = 0; lr < LOG_ROWS; lr++) {
		var lrb = makeBox(logInnerFrame, 8, 8 + lr * 31, 678, 26, {
			bg: (lr % 2 === 0) ? 0x661e2026 : 0x3314161b, radius: 3, hitPass: 1, clip: 1
		});
		var lbar = makeBox(lrb, 0, 4, 3, 18, { bg: 0xff808896, hitPass: 1 });
		var lt = makeText(lrb, 10, 4, 662, 18, '', 0, 0xfff2ece0, 0);
		logRows.push({ bar: { id: lbar, _bg: 0xff808896 }, t: lt });
	}
	makeBox(logInnerFrame, 693, 8, 6, 344, { bg: 0x55383228, radius: 3, hitPass: 1 });
	var logThumb = makeBox(logInnerFrame, 693, 8, 6, 120, { bg: 0xffe4b84c, radius: 3, hitPass: 1 });
	var logThumbObj = { id: logThumb, _x: 693, _y: 8, _w: 6, _h: 120 };
	var logPrevBtn = makeBox(logPanel, 20, 422, 82, 32, { bg: 0x01000000 });
	makeImage(logPrevBtn, 0, 0, 82, 32, { tex: AT('btn_bg') });
	makeText(logPrevBtn, 0, 7, 82, 18, '< 较早', 0, 0xfff8eed6, 1);
	var logNextBtn = makeBox(logPanel, 110, 422, 82, 32, { bg: 0x01000000 });
	makeImage(logNextBtn, 0, 0, 82, 32, { tex: AT('btn_bg') });
	makeText(logNextBtn, 0, 7, 82, 18, '最新 >', 0, 0xfff8eed6, 1);
	makeImage(logPanel, 224, 428, 20, 20, { tex: AT('ico_touch') });
	makeText(logPanel, 248, 430, 142, 18, '滑动/方向键滚动', 0, 0xffc6beb0, 0);
	makeImage(logPanel, 398, 428, 20, 20, { tex: AT('ico_circle') });
	makeText(logPanel, 422, 430, 126, 18, '关闭战报弹窗', 0, 0xffc6beb0, 0);
	var logCloseBtn = makeBox(logPanel, 588, 422, 140, 32, { bg: 0x01000000 });
	makeImage(logCloseBtn, 0, 0, 140, 32, { tex: AT('btn_bg') });
	makeImage(logCloseBtn, 20, 8, 16, 16, { tex: AT('ico_circle') });
	makeText(logCloseBtn, 38, 7, 92, 18, '关闭战报', 0, 0xfffff4dc, 1);

	// --- 9d. Authentic Upstream `game.over` Victory / Defeat Settlement Screen (7-column stats table + glass_dialog!) ---
	var overOpen = false;
	var overBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0xaa060504, hidden: true, zIndex: 45 });
	var overPanel = makeBox(overBackdrop, 140, 44, 680, 456, {
		bg: 0xf41a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, zIndex: 46
	});
	var overPanelBoxObj = { id: overPanel, _bg: 0xf41a1510, _bc: 0xbbcaa058, _bw: 1 };
	var overPanelObj = { id: overBackdrop, _vis: 0 };
	var overTitleT = makeText(overPanel, 20, 14, 640, 32, '战斗胜利', 4, 0xffffe580, 1);
	var overSubT   = makeText(overPanel, 20, 50, 640, 20, '', 0, 0xffe4dfd2, 1);
	makeBox(overPanel, 20, 74, 640, 1, { bg: 0x88b49048, hitPass: 1 });

	// Authentic upstream `game.over` table: 角色/身份 | 伤害 | 受伤 | 摸牌 | 出牌 | 杀敌 | 手牌/状态
	var overTblBox = makeBox(overPanel, 20, 82, 640, 294, {
		bg: 0x880a0806, radius: 5, borderColor: 0x558e7444, borderWidth: 1, hitPass: 1, clip: 1
	});
	var overHdr = makeBox(overTblBox, 0, 0, 640, 28, { bg: 0xcc1d1710, hitPass: 1 });
	makeText(overHdr, 14,  6, 184, 17, '武将 / 身份', 0, 0xffe8d2a0, 0);
	makeText(overHdr, 202, 6, 66,  17, '伤害', 0, 0xffff9e8c, 1);
	makeText(overHdr, 272, 6, 66,  17, '受伤', 0, 0xffffc884, 1);
	makeText(overHdr, 342, 6, 66,  17, '摸牌', 0, 0xff92e8a4, 1);
	makeText(overHdr, 412, 6, 66,  17, '出牌', 0, 0xff8ad4ff, 1);
	makeText(overHdr, 482, 6, 66,  17, '杀敌', 0, 0xffffe888, 1);
	makeText(overHdr, 552, 6, 82,  17, '手牌', 0, 0xffe8dfc8, 1);
	makeBox(overTblBox, 0, 28, 640, 1, { bg: 0x558e7444, hitPass: 1 });

	var OVER_ROW_CAP = 8;
	var overRows = [];
	for (var ori = 0; ori < OVER_ROW_CAP; ori++) {
		var orb = makeBox(overTblBox, 4, 32 + ori * 32, 632, 29, {
			bg: (ori % 2 === 0) ? 0x551a1612 : 0x2812100d, radius: 3, hidden: true, hitPass: 1, clip: 1
		});
		var orBar = makeBox(orb, 0, 4, 3, 21, { bg: 0x00000000, hitPass: 1 });
		var orIdImg = makeImage(orb, 8, 4, 20, 20, { tex: AT('id_unknown') });
		var orName = makeText(orb, 34, 6, 162, 18, '', 0, 0xfff5eedc, 0);
		var orDmg  = makeText(orb, 198, 6, 66, 18, '0', 0, 0xffffb4a4, 1);
		var orDmged = makeText(orb, 268, 6, 66, 18, '0', 0, 0xffffd8a4, 1);
		var orGain = makeText(orb, 338, 6, 66, 18, '0', 0, 0xffa8f0b8, 1);
		var orPlay = makeText(orb, 408, 6, 66, 18, '0', 0, 0xffa8dcff, 1);
		var orKill = makeText(orb, 478, 6, 66, 18, '0', 0, 0xffffec9c, 1);
		var orHand = makeText(orb, 548, 6, 80, 18, '0张', 0, 0xffe8dfc8, 1);
		overRows.push({
			id: orb, _vis: 0, _bg: (ori % 2 === 0) ? 0x551a1612 : 0x2812100d,
			bar: { id: orBar, _bg: 0x00000000 }, idImg: orIdImg,
			nameT: orName, dmgT: orDmg, dmgedT: orDmged, gainT: orGain, playT: orPlay, killT: orKill, handT: orHand
		});
	}

	// Bottom 3 ornate action buttons with real PS Vita button sprites (`ico_cross` / `ico_circle` / `ico_square`)!
	var overRematchBtn = makeBox(overPanel, 92, 392, 154, 42, { bg: 0x01000000 });
	makeImage(overRematchBtn, 0, 0, 154, 42, { tex: AT('btn_primary') });
	makeImage(overRematchBtn, 20, 12, 18, 18, { tex: AT('ico_cross') });
	makeText(overRematchBtn, 40, 10, 96, 22, '再来一局', 3, 0xffffffff, 1);
	var overCloseBtn = makeBox(overPanel, 264, 393, 152, 40, { bg: 0x01000000 });
	makeImage(overCloseBtn, 0, 0, 152, 40, { tex: AT('btn_bg') });
	makeImage(overCloseBtn, 18, 11, 18, 18, { tex: AT('ico_circle') });
	makeText(overCloseBtn, 38, 10, 98, 20, '查看终局', 2, 0xfff8f0dc, 1);
	var overCoverBtn = makeBox(overPanel, 436, 393, 152, 40, { bg: 0x01000000 });
	makeImage(overCoverBtn, 0, 0, 152, 40, { tex: AT('btn_bg') });
	makeImage(overCoverBtn, 18, 11, 18, 18, { tex: AT('ico_square') });
	makeText(overCoverBtn, 38, 10, 98, 20, '模式封面', 2, 0xfff8f0dc, 1);

	// --- 9e. Warm Imperial Guofeng 6-Tab Game Menu (smooth rounded corners + circular switches/medallion, ZERO notched corners!) ---
	var menuOpen = false;
	var menuTab = 0; // 0:开始 1:选项 2:武将 3:卡牌 4:扩展 5:其它
	var menuSideIdx = 0;
	var menuSideOff = 0;
	var menuRightFocus = 0;
	var menuGalleryPage = 0;
	var MENU_TABS = ['开始', '选项', '武将', '卡牌', '扩展', '其它'];

	var menuBackdrop = makeBox(stage, 0, 0, 960, 544, { bg: 0x8e080604, hidden: true, zIndex: 39 });
	var menuPanel = makeBox(menuBackdrop, 100, 38, 760, 468, {
		bg: 0xf41a1510, radius: 12, borderColor: 0xbbcaa058, borderWidth: 1, zIndex: 40
	});
	var menuPanelBoxObj = { id: menuPanel, _bg: 0xf41a1510, _bc: 0xbbcaa058, _bw: 1 };
	var menuPanelObj = { id: menuBackdrop, _vis: 0 };

	// Top 6-Tab Bar with `L` / `R` Vita icons + unified radius:8 warm gold selection!
	makeImage(menuPanel, 18, 15, 24, 18, { tex: AT('ico_l') });
	makeImage(menuPanel, 718, 15, 24, 18, { tex: AT('ico_r') });
	var menuTabBtns = [];
	var hitToMenuTab = Object.create(null);
	for (var mti2 = 0; mti2 < MENU_TABS.length; mti2++) {
		var tb2 = makeBox(menuPanel, 60 + mti2 * 108, 8, 100, 32, {
			bg: mti2 === 0 ? 0xe03e2d1a : 0x01000000, radius: 8,
			borderColor: mti2 === 0 ? 0xccedc668 : 0x00000000, borderWidth: mti2 === 0 ? 1 : 0
		});
		var tbt2 = makeText(tb2, 0, 5, 100, 22, MENU_TABS[mti2], 3, mti2 === 0 ? 0xfffff4d2 : 0xffb8ab96, 1);
		menuTabBtns.push({
			id: tb2, _bg: mti2 === 0 ? 0xe03e2d1a : 0x01000000, _bc: mti2 === 0 ? 0xccedc668 : 0x00000000, _bw: mti2 === 0 ? 1 : 0,
			t: tbt2
		});
		hitToMenuTab[tb2] = mti2;
	}
	makeBox(menuPanel, 18, 46, 724, 1, { bg: 0x66caa058, hitPass: 1 });

	// Left Sidebar (unified radius:8 rounded rows + circular jade enabled indicators!)
	var MENU_SIDE_ROWS = 8;
	var menuSideBtns = [];
	var hitToMenuSide = Object.create(null);
	for (var msi2 = 0; msi2 < MENU_SIDE_ROWS; msi2++) {
		var sb3 = makeBox(menuPanel, 18, 56 + msi2 * 40, 174, 34, {
			bg: 0xcc231c16, radius: 8, borderColor: 0x55a88a54, borderWidth: 1, clip: 1
		});
		var sbt3 = makeText(sb3, 12, 8, 132, 19, '', 0, 0xffe2d6be, 0);
		var sbd3 = makeBox(sb3, 152, 12, 10, 10, { bg: 0xff62d888, radius: 5, hidden: true, hitPass: 1 });
		menuSideBtns.push({ id: sb3, _vis: 1, _bg: 0xcc231c16, _bc: 0x55a88a54, _bw: 1, t: sbt3, dot: { id: sbd3, _vis: 0 } });
		hitToMenuSide[sb3] = msi2;
	}
	var menuSideUpBtn = makeBox(menuPanel, 18, 378, 82, 26, { bg: 0x01000000, hidden: true });
	makeImage(menuSideUpBtn, 0, 0, 82, 26, { tex: AT('btn_bg') });
	makeText(menuSideUpBtn, 0, 5, 82, 17, '< 上页', 0, 0xfff5e8cc, 1);
	var menuSideUpObj = { id: menuSideUpBtn, _vis: 0 };
	var menuSideDnBtn = makeBox(menuPanel, 110, 378, 82, 26, { bg: 0x01000000, hidden: true });
	makeImage(menuSideDnBtn, 0, 0, 82, 26, { tex: AT('btn_bg') });
	makeText(menuSideDnBtn, 0, 5, 82, 17, '下页 >', 0, 0xfff5e8cc, 1);
	var menuSideDnObj = { id: menuSideDnBtn, _vis: 0 };
	var menuSidePageT = makeText(menuPanel, 18, 408, 174, 16, '', 6, 0xffbaa88c, 1);

	// Warm gold hairline vertical divider between sidebar and right panel
	makeBox(menuPanel, 202, 56, 1, 366, { bg: 0x44caa058, hitPass: 1 });

	// Right View A — Warm Rounded List Cards (unified radius:8, zero solid bar strips!) + True Rounded Pill Toggle Switches
	var mListPane = makeBox(menuPanel, 214, 54, 530, 368, { bg: 0x00000000, hitPass: 1 });
	var mListPaneObj = { id: mListPane, _vis: 1 };
	var mListHeadT = makeText(mListPane, 4, 2, 430, 24, '', 2, 0xfff4d280, 0);
	var mListDescT = makeText(mListPane, 4, 26, 430, 18, '', 6, 0xffc6baa4, 0);
	var mModeThumbBox = makeBox(mListPane, 444, 0, 82, 44, { bg: 0xcc221a14, radius: 8, borderColor: 0xaa9c7e48, borderWidth: 1, hidden: true, hitPass: 1, clip: 1 });
	var mModeThumbImg = makeImage(mModeThumbBox, 1, 1, 80, 42, { hidden: true, radius: 7 });
	var mModeThumbObj = { id: mModeThumbBox, _vis: 0 };
	var mListRows = [];
	var hitToListRow = Object.create(null);
	for (var mri = 0; mri < 6; mri++) {
		var lrb2 = makeBox(mListPane, 0, 50 + mri * 44, 526, 38, {
			bg: 0xcc231c16, radius: 8, borderColor: 0x55a88a54, borderWidth: 1, hidden: true, clip: 1
		});
		var lrIco1 = makeImage(lrb2, 14, 9, 20, 20, { hidden: true });
		var lrSep  = makeText(lrb2, 36, 10, 14, 19, '/', 0, 0xffc8baa4, 1);
		setVisible(lrSep, false);
		var lrIco2 = makeImage(lrb2, 52, 9, 20, 20, { hidden: true });
		var lrL = makeText(lrb2, 16, 10, 256, 19, '', 0, 0xfff8f0e0, 0);
		var lrR = makeText(lrb2, 276, 10, 236, 19, '', 0, 0xfff2cc72, 2);
		var lrTogTrack = makeBox(lrb2, 464, 8, 46, 22, { bg: 0xff3a3128, radius: 11, borderColor: 0x88b49658, borderWidth: 1, hidden: true, hitPass: 1 });
		var lrTogKnob  = makeBox(lrb2, 466, 10, 18, 18, { bg: 0xfffff8e8, radius: 9, hidden: true, hitPass: 1 });
		mListRows.push({
			id: lrb2, _vis: 0, _bg: 0xcc231c16, _bc: 0x55a88a54, _bw: 1,
			ico1: lrIco1, sep: lrSep, ico2: lrIco2,
			l: lrL, r: lrR,
			togBg: { id: lrTogTrack, _vis: 0, _bg: 0xff3a3128, _bc: 0x88b49658, _bw: 1 },
			togTh: { id: lrTogKnob, _vis: 0, _x: 466, _y: 10 },
			action: null
		});
		hitToListRow[lrb2] = mri;
	}

	// Right View B — 4x2 Gallery Pane (Tab 2 武将 26-pack portraits + Tab 3 卡牌 10-pack Ten-Year cards!)
	var mGalPane = makeBox(menuPanel, 214, 54, 530, 366, { bg: 0x00000000, hidden: true, hitPass: 1 });
	var mGalPaneObj = { id: mGalPane, _vis: 0 };
	var mGalTitleT = makeText(mGalPane, 2, 2, 256, 22, '', 2, 0xfff4d280, 0);
	var mGalToggleBtn = makeBox(mGalPane, 264, 0, 124, 28, { bg: 0x01000000, clip: 1 });
	var mGalToggleImg = makeImage(mGalToggleBtn, 0, 0, 124, 28, { tex: AT('btn_primary') });
	var mGalToggleT = makeText(mGalToggleBtn, 4, 5, 116, 18, '已启用 · 关', 0, 0xfffff6dc, 1);
	var mGalReloadBtn = makeBox(mGalPane, 396, 0, 128, 28, { bg: 0x01000000, clip: 1 });
	makeImage(mGalReloadBtn, 0, 0, 128, 28, { tex: AT('btn_primary') });
	makeText(mGalReloadBtn, 4, 5, 120, 18, '保存并重启', 0, 0xfffff6dc, 1);
	var mGalDescT = makeText(mGalPane, 2, 30, 522, 16, '', 6, 0xffc4b8a2, 0);

	var mGalCards = [];
	var hitToGalCard = Object.create(null);
	for (var mgi = 0; mgi < 8; mgi++) {
		var mgc = mgi % 4, mgr = (mgi / 4) | 0;
		var gcb = makeBox(mGalPane, 4 + mgc * 130, 52 + mgr * 144, 120, 134, {
			bg: 0xcc231c16, radius: 8, borderColor: 0x77b49658, borderWidth: 1, hidden: true
		});
		var gcPort = makeImage(gcb, 33, 5, 67, 106, { hidden: true });
		var gcFrame = makeImage(gcb, 18, 3, 84, 110, { hidden: true, tex: AT('camp_shu') });
		var gcCard = makeImage(gcb, 21, 4, 78, 108, { hidden: true });
		var gcName = makeText(gcb, 4, 114, 112, 18, '', 6, 0xfff6ecd8, 1);
		mGalCards.push({ id: gcb, _vis: 0, portImg: gcPort, frameImg: gcFrame, cardImg: gcCard, nameT: gcName, itemId: '', itemKind: '' });
		hitToGalCard[gcb] = mgi;
	}
	var mGalPrevBtn = makeBox(mGalPane, 4, 340, 74, 24, { bg: 0x01000000 });
	makeImage(mGalPrevBtn, 0, 0, 74, 24, { tex: AT('btn_bg') });
	makeText(mGalPrevBtn, 0, 3, 74, 18, '< 上页', 0, 0xfff5e8cc, 1);
	var mGalInfoBox = makeBox(mGalPane, 84, 340, 358, 24, {
		bg: 0x66120e0a, radius: 6, borderColor: 0x44a88a54, borderWidth: 1, hitPass: 1, clip: 1
	});
	var mGalInfoT = makeText(mGalInfoBox, 6, 4, 346, 16, '', 6, 0xffe8dcc0, 1);
	var mGalNextBtn = makeBox(mGalPane, 448, 340, 74, 24, { bg: 0x01000000 });
	makeImage(mGalNextBtn, 0, 0, 74, 24, { tex: AT('btn_bg') });
	makeText(mGalNextBtn, 0, 3, 74, 18, '下页 >', 0, 0xfff5e8cc, 1);

	// Harmonious Warm Antique-Bronze Footer Action Button (`继续` / `保存` / `返回`, unified radius:8, flush right!)
	var menuRoundBtn = makeBox(menuPanel, 656, 424, 84, 32, {
		bg: 0xf03d2c19, radius: 8, borderColor: 0xdde0ba68, borderWidth: 1
	});
	makeImage(menuRoundBtn, 11, 8, 16, 16, { tex: AT('ico_circle') });
	var menuRoundT = makeText(menuRoundBtn, 30, 6, 46, 20, '继续', 2, 0xfffff4d8, 1);

	var mf = makeBox(menuPanel, 18, 430, 620, 26, { bg: 0x00000000, hitPass: 1 });
	makeImage(mf, 0,   3, 20, 20, { tex: AT('ico_dpad') });
	makeText(mf,  24,  4, 46, 18, '选择', 6, 0xffc6baa4, 0);
	makeImage(mf, 76,  3, 20, 20, { tex: AT('ico_cross') });
	makeText(mf,  100, 4, 46, 18, '确认', 6, 0xffc6baa4, 0);
	makeImage(mf, 152, 3, 20, 20, { tex: AT('ico_square') });
	makeText(mf,  176, 4, 76, 18, '快捷启/续', 6, 0xffc6baa4, 0);
	makeImage(mf, 258, 3, 20, 20, { tex: AT('ico_circle') });
	makeText(mf,  282, 4, 46, 18, '关闭', 6, 0xffc6baa4, 0);

	// ============================================================================
	// 10. Menu, Inspector, 2-Tab Deck Monitor, Battle Log & Victory Refreshers
	// ============================================================================
	function getCharMenuPacks() {
		return [{
			id: '_dyn_skins',
			name: _hasDynamicDlc ? '★ 实时动皮' : '☆ 实时动皮',
			desc: _hasDynamicDlc
				? ('实时动皮包已就绪 · 覆盖 ' + _dynHeroIds.length + ' 位武将 (' + _dynUniqueSkinCount + ' 套60FPS动皮)，点击武将按 □ 换肤')
				: '未检测到 dlc_dynamic_skins.pak · 请放入 ux0:data/noname/packs/ 后点击右侧「重新检测」'
		}].concat(ALL_CHAR_PACKS);
	}
	function getMenuSidebarItems() {
		if (menuTab === 0) {
			var list = [{ id: '_cur', name: '当前对局' }];
			for (var i = 0; i < ALL_MODES.length; i++) list.push({ id: ALL_MODES[i].id, name: ALL_MODES[i].full });
			return list;
		}
		if (menuTab === 1) return [
			{ id: 'appear', name: '外观' },
			{ id: 'skins', name: _hasDynamicDlc ? '★ 动皮' : '动皮' },
			{ id: 'general', name: '通用' },
			{ id: 'audio', name: '音效' },
			{ id: 'ctrl', name: '控制' }
		];
		if (menuTab === 2) return getCharMenuPacks();
		if (menuTab === 3) return ALL_CARD_PACKS;
		if (menuTab === 4) return ALL_EXTENSIONS;
		return [{ id: 'stats', name: '对局统计' }, { id: 'help', name: '按键指南' }, { id: 'about', name: '关于版本' }];
	}

	var _packCharListCache = Object.create(null);
	var _packCardListCache = Object.create(null);
	function collectPackCharIds(packId, nn) {
		if (packId === '_dyn_skins') return _hasDynamicDlc ? _dynHeroIds : [];
		var lib = nn && nn.lib;
		if (lib && lib.characterPack && lib.characterPack[packId]) {
			if (_packCharListCache[packId]) return _packCharListCache[packId];
			var out = Object.keys(lib.characterPack[packId]);
			if (out.length > 0) { _packCharListCache[packId] = out; return out; }
		}
		if (packId === 'extra') return ['shen_guanyu', 'shen_lvbu', 'shen_caocao', 'shen_zhugeliang', 'shen_zhouyu', 'shen_zhaoyun', 'shen_simayi', 'shen_lvmeng'];
		if (packId === 'standard') return ['liubei', 'guanyu', 'zhangfei', 'zhugeliang', 'zhaoyun', 'caocao', 'simayi', 'xiahoudun'];
		return [];
	}
	function collectPackCardIds(packId, nn) {
		var lib = nn && nn.lib;
		if (lib && lib.cardPack && Array.isArray(lib.cardPack[packId]) && lib.cardPack[packId].length > 0) {
			if (_packCardListCache[packId]) return _packCardListCache[packId];
			var uniq = [], seen = Object.create(null);
			for (var i = 0; i < lib.cardPack[packId].length; i++) {
				var k = lib.cardPack[packId][i];
				if (k && !seen[k]) { seen[k] = 1; uniq.push(k); }
			}
			_packCardListCache[packId] = uniq;
			return uniq;
		}
		if (packId === 'extra') return ['jiu', 'huogong', 'tiesuo', 'tengjia', 'baiyin', 'guding', 'zhuque', 'bingliang'];
		return ['sha', 'shan', 'tao', 'wuzhong', 'guohe', 'shunshou', 'juedou', 'nanman'];
	}

	function applyThemeVisuals(themeId) {
		activeThemeId = themeId;
		var pal = getThemePalette();
		setBoxColors(menuPanelBoxObj, pal.panelBg, pal.border, 1);
		setBoxColors(inspectPanelBoxObj, pal.panelBg, pal.border, 1);
		setBoxColors(logPanelBoxObj, pal.panelBg, pal.border, 1);
		setBoxColors(brawlPanelBoxObj, pal.panelBg, pal.border, 1);
		setBoxColors(pilePanelBoxObj, undefined, pal.border, 1);
		setBoxColors(overPanelBoxObj, undefined, pal.accent, 1);
		setBoxColors(cardTipObj, pal.tipBg, pal.accent, 1);
	}
	function applyThemeLive(themeId) {
		applyThemeVisuals(themeId);
		writeCfg({ theme: themeId });
		var nn = g.__noname;
		if (nn && nn.lib && nn.lib.config) nn.lib.config.theme = themeId;
	}
	applyThemeVisuals(activeThemeId);

	function toggleAutoAI(nn) {
		if (!nn || !nn._status) return;
		var _status = nn._status, ui = nn.ui, game = nn.game;
		resetClickFlags(nn);
		var wasAuto = !!_status.auto;
		if (ui && ui.click && typeof ui.click.auto === 'function') {
			try { ui.click.auto('forced'); } catch (e) {}
		}
		// Guarantee clean state transition even if ui.auto wasn't initialized yet or event lacked _status.imchoosing
		if (!wasAuto) {
			if (!_status.auto) {
				_status.auto = true;
				if (ui && ui.auto && ui.auto.classList) ui.auto.classList.add('glow');
				if (ui && ui.arena && ui.arena.classList) ui.arena.classList.add('auto');
			}
			if (_status.paused && _status.event) {
				var ev = _status.event;
				if ((ev.name === 'chooseToMove' || ev.name === 'chooseToMove_new') && moveActive) {
					commitMoveDialog(nn, false);
				} else if (typeof ev.switchToAuto === 'function') {
					try {
						if (ui && ui.confirm && typeof ui.confirm.close === 'function') ui.confirm.close();
						if (ui && ui.control && typeof ui.control.hide === 'function') ui.control.hide();
						ev.switchToAuto();
						if (_status.paused && game && typeof game.resume === 'function') game.resume();
					} catch (e) {}
				}
			}
		} else {
			_status.auto = false;
			if (ui && ui.control && typeof ui.control.show === 'function') {
				try { ui.control.show(); } catch (e) {}
			}
			if (ui && ui.auto && ui.auto.classList) ui.auto.classList.remove('glow');
			if (ui && ui.arena && ui.arena.classList) ui.arena.classList.remove('auto');
			if (_status.paused && _status.imchoosing && game && typeof game.check === 'function') {
				try { game.check(); } catch (e) {}
			}
		}
		resetClickFlags(nn);
	}
	g.__nnToggleAuto = function () { toggleAutoAI(g.__noname); };
	function applyBgmLive(bgmFile) {
		if (bgmFile === 'music_off' || bgmFile === 'off') {
			activeBgmOn = false;
		} else if (bgmFile) {
			activeBgmFile = bgmFile;
			activeBgmOn = true;
		}
		syncAudioGains();
		var upstreamVal = (!activeBgmOn || activeBgmFile === 'off') ? 'music_off' : activeBgmFile;
		writeCfg({ background_music: upstreamVal, vita_bgm_on: activeBgmOn, vita_bgm_vol: activeBgmVol });
		if (g.__noname && g.__noname.lib && g.__noname.lib.config) {
			g.__noname.lib.config.background_music = upstreamVal;
		}
		if (!activeBgmOn || activeBgmFile === 'off') {
			if (typeof __nn.music_stop === 'function') __nn.music_stop();
		} else if (typeof __nn.music_play === 'function') {
			var bVol255 = Math.max(1, Math.min(255, Math.round(220 * activeBgmVol / 100)));
			__nn.music_play('audio/background/' + activeBgmFile, bVol255);
			bgmStarted = true;
		}
	}
	function applyBgmVolLive() {
		syncAudioGains();
		writeCfg({ vita_bgm_on: activeBgmOn, vita_bgm_vol: activeBgmVol });
		if (!activeBgmOn || activeBgmFile === 'off') {
			if (typeof __nn.music_stop === 'function') __nn.music_stop();
		} else {
			var bVol255 = Math.max(1, Math.min(255, Math.round(220 * activeBgmVol / 100)));
			if (bgmStarted && typeof __nn.music_vol === 'function') __nn.music_vol(bVol255);
			else if (typeof __nn.music_play === 'function') { __nn.music_play('audio/background/' + activeBgmFile, bVol255); bgmStarted = true; }
		}
	}
	function applySfxLive() {
		syncAudioGains();
		writeCfg({ vita_sfx_on: activeSfxOn, vita_sfx_vol: activeSfxVol });
	}
	function toggleCharPack(packId) {
		if (packId === '_dyn_skins') {
			execMenuAction(_hasDynamicDlc ? 'toggle_auto_dyn' : 'rescan_paks');
			return;
		}
		var c = readCfg();
		var arr = Array.isArray(c.characters) ? c.characters.slice() : ['standard', 'shenhua', 'refresh', 'yijiang', 'extra', 'sp'];
		var idx = arr.indexOf(packId);
		if (idx >= 0) { if (arr.length > 1) arr.splice(idx, 1); }
		else arr.push(packId);
		writeCfg({ characters: arr });
		refreshMenuLabels();
	}
	function toggleCardPack(packId) {
		var c = readCfg();
		var arr = Array.isArray(c.cards) ? c.cards.slice() : ['standard', 'extra', 'sp', 'guozhan'];
		var idx = arr.indexOf(packId);
		if (idx >= 0) { if (arr.length > 1) arr.splice(idx, 1); }
		else arr.push(packId);
		writeCfg({ cards: arr });
		refreshMenuLabels();
	}
	function switchModeNow(modeId) {
		if (!modeId || modeId === '_cur') { closeAllOverlays(); return; }
		writeCfg({ mode: modeId }, true);
		closeAllOverlays();
		mainMenuOpen = false;
		setVisible(mainMenuObj, false);
		__nn.reload();
	}

	function execMenuAction(act) {
		if (!act) return;
		var nn = g.__noname;
		var c = readCfg();
		if (act === 'resume') {
			closeAllOverlays();
			if (mainMenuOpen && isLiveMatchReady(nn)) { mainMenuOpen = false; refreshMainMenu(); }
			return;
		}
		if (act === 'hot_reload') { closeAllOverlays(); __nn.reload(); return; }
		if (act === 'open_log') { closeAllOverlays(); logScrollOff = 0; logOpen = true; setVisible(logPanelObj, true); refreshLogPanel(); return; }
		if (act === 'open_cover') { openMainMenuCover(); return; }
		if (act === 'toggle_auto') { toggleAutoAI(nn); refreshMenuLabels(); return; }
		if (act === 'toggle_pile') { closeAllOverlays(); pileOpen = true; setVisible(pilePanelObj, true); refreshPilePanel(); return; }
		if (act === 'toggle_perf') { g.__nnPerfHud = !g.__nnPerfHud; refreshMenuLabels(); return; }
		if (act === 'cycle_bg') {
			var bi = 0;
			for (var i = 0; i < BG_PRESETS.length; i++) if (BG_PRESETS[i].file === activeBgFile) { bi = i; break; }
			activeBgFile = BG_PRESETS[(bi + 1) % BG_PRESETS.length].file;
			writeCfg({ vita_bg: activeBgFile });
			applyBgImage();
			refreshMenuLabels();
			refreshMainMenu();
			return;
		}
		if (act === 'cycle_mascot') {
			var mi = 0;
			for (var m = 0; m < MASCOT_PRESETS.length; m++) if (MASCOT_PRESETS[m].id === activeMascotId) { mi = m; break; }
			activeMascotId = MASCOT_PRESETS[(mi + 1) % MASCOT_PRESETS.length].id;
			writeCfg({ vita_mascot: activeMascotId });
			syncMascotSpec();
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_servant') {
			var servList = [];
			for (var sm = 0; sm < MASCOT_PRESETS.length; sm++) {
				if (String(MASCOT_PRESETS[sm].id || '').indexOf('serv_') === 0) servList.push(MASCOT_PRESETS[sm]);
			}
			if (servList.length > 0) {
				var curS = -1;
				for (var sm2 = 0; sm2 < servList.length; sm2++) if (servList[sm2].id === activeMascotId) { curS = sm2; break; }
				activeMascotId = servList[(curS + 1) % servList.length].id;
				writeCfg({ vita_mascot: activeMascotId });
				syncMascotSpec();
				refreshMenuLabels();
			} else {
				execMenuAction('cycle_mascot');
			}
			return;
		}
		if (act === 'toggle_auto_dyn') {
			autoDynSkin = !autoDynSkin;
			writeCfg({ vita_auto_dyn_skin: autoDynSkin }, true);
			_skinVersion++;
			_charPortCache = Object.create(null);
			_dualCropCache = Object.create(null);
			_wideCropCache = Object.create(null);
			refreshMenuLabels();
			return;
		}
		if (act === 'open_dyn_gallery') {
			menuTab = 2;
			menuSideIdx = 0;
			menuSideOff = 0;
			menuRightFocus = 0;
			menuGalleryPage = 0;
			refreshMenuLabels();
			return;
		}
		if (act === 'rescan_paks') {
			if (typeof __nn.rescan_paks === 'function') {
				try { __nn.rescan_paks(); } catch (e) {}
			}
			loadDynamicManifest();
			_skinVersion++;
			_vfsTexCache = Object.create(null);
			_charPortCache = Object.create(null);
			_dualCropCache = Object.create(null);
			_wideCropCache = Object.create(null);
			syncMascotSpec();
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_vfx') {
			activeVfxLevel = (activeVfxLevel + 1) % 3;
			writeCfg({ vita_vfx: activeVfxLevel });
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_theme') {
			var ti = 0;
			for (var t = 0; t < THEME_LIST.length; t++) if (THEME_LIST[t].id === activeThemeId) { ti = t; break; }
			applyThemeLive(THEME_LIST[(ti + 1) % THEME_LIST.length].id);
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_hp') {
			var hi = 0;
			for (var h = 0; h < HP_STYLES.length; h++) if (HP_STYLES[h].id === activeHpStyle) { hi = h; break; }
			activeHpStyle = HP_STYLES[(hi + 1) % HP_STYLES.length].id;
			writeCfg({ hp_style: activeHpStyle });
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_cardback') {
			var ci = 0;
			for (var k = 0; k < CARDBACK_STYLES.length; k++) if (CARDBACK_STYLES[k].id === activeCardbackStyle) { ci = k; break; }
			activeCardbackStyle = CARDBACK_STYLES[(ci + 1) % CARDBACK_STYLES.length].id;
			writeCfg({ cardback_style: activeCardbackStyle });
			refreshMenuLabels();
			return;
		}
		if (act === 'toggle_bgm_on') {
			activeBgmOn = !activeBgmOn;
			if (activeBgmOn && activeBgmFile === 'off') activeBgmFile = 'music_default.mp3';
			applyBgmVolLive();
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_bgm_vol') {
			var bSteps = [25, 50, 75, 100];
			var bIdx = bSteps.indexOf(activeBgmVol);
			activeBgmVol = bSteps[(bIdx + 1) % bSteps.length];
			activeBgmOn = true;
			applyBgmVolLive();
			refreshMenuLabels();
			return;
		}
		if (act === 'toggle_sfx_on') {
			activeSfxOn = !activeSfxOn;
			applySfxLive();
			if (activeSfxOn) playEffectSfx('equip1', 210);
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_sfx_vol') {
			var sSteps = [25, 50, 75, 100];
			var sIdx = sSteps.indexOf(activeSfxVol);
			activeSfxVol = sSteps[(sIdx + 1) % sSteps.length];
			activeSfxOn = true;
			applySfxLive();
			playEffectSfx('equip1', 210);
			refreshMenuLabels();
			return;
		}
		if (act === 'test_sfx') {
			if (activeSfxOn) playEffectSfx('game_start', 215);
			return;
		}
		if (act === 'cycle_bgm') {
			var playableBgms = [];
			for (var bp = 0; bp < BGM_PRESETS.length; bp++) if (BGM_PRESETS[bp].file !== 'off') playableBgms.push(BGM_PRESETS[bp]);
			var gi = 0;
			for (var b = 0; b < playableBgms.length; b++) if (playableBgms[b].file === activeBgmFile) { gi = b; break; }
			applyBgmLive(playableBgms[(gi + 1) % playableBgms.length].file);
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_speed') {
			var spds = ['vfast', 'vvfast', 'fast', 'normal'];
			var cur = c.game_speed || 'vfast';
			var nxt = spds[(spds.indexOf(cur) + 1) % spds.length];
			writeCfg({ game_speed: nxt });
			if (nn && nn.lib && nn.lib.config) nn.lib.config.game_speed = nxt;
			refreshMenuLabels();
			return;
		}
		if (act === 'cycle_sort') {
			var si2 = 0;
			for (var s = 0; s < SORT_PRESETS.length; s++) if (SORT_PRESETS[s].id === activeSortMode) { si2 = s; break; }
			activeSortMode = SORT_PRESETS[(si2 + 1) % SORT_PRESETS.length].id;
			writeCfg({ sort: activeSortMode });
			if (nn && nn.lib && nn.lib.config) nn.lib.config.sort = activeSortMode;
			sortHumanHandNow(nn);
			refreshMenuLabels();
			return;
		}
		if (act.indexOf('start_mode:') === 0) { switchModeNow(act.slice(11)); return; }
		if (act.indexOf('submode:') === 0) { cycleSubModeFor(act.slice(8), 1); mainMenuSubDirty = true; refreshMenuLabels(); return; }
		if (act === 'id_mode') {
			var ims = ['normal', 'zhong', 'stratagem', 'purple'];
			var curIm = c.identity_mode_mode_config_identity || 'normal';
			var nxtIm = ims[(ims.indexOf(curIm) + 1) % ims.length];
			var patchIm = { identity_mode_mode_config_identity: nxtIm };
			if (nxtIm === 'zhong' || nxtIm === 'purple') patchIm.player_number_mode_config_identity = '8';
			writeCfg(patchIm); mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'id_pnum') {
			var pns = ['2', '3', '4', '5', '6', '7', '8'];
			var curPn = String(c.player_number_mode_config_identity || '8');
			var nxtPn = pns[(pns.indexOf(curPn) + 1) % pns.length];
			var patchPn = { player_number_mode_config_identity: nxtPn };
			if (nxtPn !== '8' && (c.identity_mode_mode_config_identity === 'zhong' || c.identity_mode_mode_config_identity === 'purple')) {
				patchPn.identity_mode_mode_config_identity = 'normal';
			}
			writeCfg(patchPn);
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'gz_mode') {
			var gms = ['normal', 'yingbian', 'jiubian', 'old', 'free'];
			var curGm = c.guozhan_mode_mode_config_guozhan || 'normal';
			writeCfg({ guozhan_mode_mode_config_guozhan: gms[(gms.indexOf(curGm) + 1) % gms.length] });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'gz_pnum') {
			var gpns = ['2', '3', '4', '5', '6', '7', '8'];
			var curGp = String(c.player_number_mode_config_guozhan || '8');
			writeCfg({ player_number_mode_config_guozhan: gpns[(gpns.indexOf(curGp) + 1) % gpns.length] });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'toggle_double') {
			writeCfg({ double_character_mode_config_identity: !c.double_character_mode_config_identity });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'toggle_ddz_double') {
			writeCfg({ double_character_mode_config_doudizhu: !c.double_character_mode_config_doudizhu });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'toggle_vs_assign') {
			var isFour = (c.versus_mode_mode_config_versus === 'four');
			if (isFour) writeCfg({ four_assign_mode_config_versus: !c.four_assign_mode_config_versus });
			else writeCfg({ two_assign_mode_config_versus: !c.two_assign_mode_config_versus });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'toggle_vs_prot') {
			writeCfg({ replace_handcard_two_mode_config_versus: !(c.replace_handcard_two_mode_config_versus !== false) });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'toggle_single_ctrl') {
			writeCfg({ single_control_mode_config_single: !c.single_control_mode_config_single });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'toggle_boss_ctrl') {
			writeCfg({ single_control_mode_config_boss: !c.single_control_mode_config_boss });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'toggle_stone_double') {
			writeCfg({ double_character_mode_config_stone: !c.double_character_mode_config_stone });
			mainMenuSubDirty = true; refreshMenuLabels(); return;
		}
		if (act === 'enable_hot10') {
			var allIds = [];
			for (var aci = 0; aci < ALL_CHAR_PACKS.length; aci++) allIds.push(ALL_CHAR_PACKS[aci].id);
			var curChars = Array.isArray(c.characters) ? c.characters : [];
			var nextChars = (curChars.length >= allIds.length - 1)
				? ['standard', 'shenhua', 'refresh', 'yijiang', 'extra', 'sp']
				: allIds;
			writeCfg({ characters: nextChars });
			refreshMenuLabels();
			return;
		}
		if (act.indexOf('toggle_ext:') === 0) {
			var extId = act.slice(11);
			var cfgKey = 'extension_' + extId + '_enable';
			var nextOn = !(c[cfgKey] !== false);
			var extPatch = {};
			extPatch[cfgKey] = nextOn;
			writeCfg(extPatch);
			if (nn && nn.lib && nn.lib.config) nn.lib.config[cfgKey] = nextOn;
			refreshMenuLabels();
			return;
		}
		if (act === 'quit_app') { __nn.quit(); return; }
	}

	function refreshMenuLabels() {
		var nn = g.__noname;
		var c = readCfg();
		for (var t = 0; t < MENU_TABS.length; t++) {
			var on = (t === menuTab);
			setBoxColors(menuTabBtns[t], on ? 0xe03e2d1a : 0x01000000, on ? 0xccedc668 : 0x00000000, on ? 1 : 0);
			setText(menuTabBtns[t].t, MENU_TABS[t], on ? 0xfffff4d2 : 0xffb8ab96);
		}
		setText(menuRoundT, menuTab === 0 ? '继续' : (menuTab === 2 || menuTab === 3 ? '保存' : '返回'));

		var items = getMenuSidebarItems();
		if (menuSideIdx >= items.length) menuSideIdx = Math.max(0, items.length - 1);
		if (menuSideIdx < menuSideOff) menuSideOff = menuSideIdx;
		if (menuSideIdx >= menuSideOff + MENU_SIDE_ROWS) menuSideOff = menuSideIdx - MENU_SIDE_ROWS + 1;
		menuSideOff = Math.max(0, Math.min(Math.max(0, items.length - MENU_SIDE_ROWS), menuSideOff));

		var enabledChars = Array.isArray(c.characters) ? c.characters : ['standard', 'shenhua', 'refresh', 'yijiang', 'extra', 'sp'];
		var enabledCards = Array.isArray(c.cards) ? c.cards : ['standard', 'extra', 'sp', 'guozhan'];

		for (var i = 0; i < MENU_SIDE_ROWS; i++) {
			var idx = menuSideOff + i;
			var sb = menuSideBtns[i];
			if (idx < items.length) {
				setVisible(sb, true);
				var sel = (idx === menuSideIdx);
				setBoxColors(sb, sel ? 0xf048341c : 0xcc231c16, sel ? 0xffeec464 : 0x55a88a54, 1);
				setText(sb.t, items[idx].name, sel ? 0xfffff6dc : 0xffdfd2bc);
				var showDot = (menuTab === 2 && (items[idx].id === '_dyn_skins' ? (_hasDynamicDlc && autoDynSkin) : enabledChars.indexOf(items[idx].id) >= 0)) ||
				              (menuTab === 3 && enabledCards.indexOf(items[idx].id) >= 0);
				setVisible(sb.dot, showDot);
			} else {
				setVisible(sb, false);
			}
		}
		var needPage = items.length > MENU_SIDE_ROWS;
		setVisible(menuSideUpObj, needPage);
		setVisible(menuSideDnObj, needPage);
		var sideTotalPg = Math.max(1, Math.ceil(items.length / MENU_SIDE_ROWS));
		var sideCurPg = Math.min(sideTotalPg, Math.floor(menuSideIdx / MENU_SIDE_ROWS) + 1);
		setText(menuSidePageT, needPage ? ('第 ' + sideCurPg + '/' + sideTotalPg + ' 页 (共' + items.length + '项)') : '');

		var isGal = (menuTab === 2 || menuTab === 3);
		setVisible(mListPaneObj, !isGal);
		setVisible(mGalPaneObj, isGal);

		if (!isGal) {
			var rows = [];
			var head = '', desc = '';
			if (menuTab === 0) {
				var curItem = items[menuSideIdx] || items[0];
				if (curItem.id === '_cur') {
					head = '当前对局 · 快捷控制';
					desc = '当前模式：' + (c.mode || 'identity') + ' · 随时一键托管、重开或返回封面';
					var isAuto = !!(nn && nn._status && nn._status.auto);
					rows = [
						{ l: '继续当前对局', r: '返回牌局 >', a: 'resume', primary: true },
						{ l: '智能托管', toggle: isAuto, a: 'toggle_auto' },
						{ l: '重新开始本局', r: '热重载 >', a: 'hot_reload' },
						{ l: '本局战报记录', r: '查看日志 >', a: 'open_log' },
						{ l: '返回模式封面', r: '11 模式封面 >', a: 'open_cover' }
					];
				} else {
					var mObj = ALL_MODES[menuSideIdx - 1] || ALL_MODES[0];
					head = mObj.full;
					desc = mObj.desc;
					if (mObj.id === 'identity') {
						var imCur = c.identity_mode_mode_config_identity || 'normal';
						var pnCur = String(c.player_number_mode_config_identity || '8');
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:identity', primary: true },
							{ l: '身份玩法（标准/明忠/谋攻）', r: (ID_MODE_LABELS[imCur] || '标准') + ' >', a: 'id_mode' },
							{ l: '游戏人数（2–8人）', r: pnCur + '人' + (pnCur === '2' ? ' (1v1)' : '') + ' >', a: 'id_pnum' },
							{ l: '双将身份模式', toggle: !!c.double_character_mode_config_identity, a: 'toggle_double' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					} else if (mObj.id === 'guozhan') {
						var gmCur = c.guozhan_mode_mode_config_guozhan || 'normal';
						var gpCur = String(c.player_number_mode_config_guozhan || '8');
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:guozhan', primary: true },
							{ l: '国战牌堆模式', r: (GZ_MODE_LABELS[gmCur] || '势备') + ' >', a: 'gz_mode' },
							{ l: '游戏人数（2–8人）', r: gpCur + '人 >', a: 'gz_pnum' },
							{ l: '一键全开 26 官方武将包（含悟空/魔貂蝉）', r: '点击切换', a: 'enable_hot10' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					} else if (mObj.id === 'versus') {
						var vsAssignOn = (c.versus_mode_mode_config_versus === 'four') ? !!c.four_assign_mode_config_versus : !!c.two_assign_mode_config_versus;
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:versus', primary: true },
							{ l: '对决玩法（几v几）', r: getSubModeLabel('versus'), a: 'submode:versus' },
							{ l: '代替队友选将', toggle: vsAssignOn, a: 'toggle_vs_assign' },
							{ l: '四号位保护 (2v2)', toggle: (c.replace_handcard_two_mode_config_versus !== false), a: 'toggle_vs_prot' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					} else if (mObj.id === 'doudizhu') {
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:doudizhu', primary: true },
							{ l: '斗地主玩法 (1v2)', r: getSubModeLabel('doudizhu'), a: 'submode:doudizhu' },
							{ l: '双将斗地主', toggle: !!c.double_character_mode_config_doudizhu, a: 'toggle_ddz_double' },
							{ l: '一键全开 26 官方武将包（含悟空/魔貂蝉）', r: '点击切换', a: 'enable_hot10' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					} else if (mObj.id === 'single') {
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:single', primary: true },
							{ l: '单挑玩法 (1v1)', r: getSubModeLabel('single'), a: 'submode:single' },
							{ l: '单人控制双将', toggle: !!c.single_control_mode_config_single, a: 'toggle_single_ctrl' },
							{ l: '一键全开 26 官方武将包（含悟空/魔貂蝉）', r: '点击切换', a: 'enable_hot10' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					} else if (mObj.id === 'boss') {
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:boss', primary: true },
							{ l: '单人控制全盟军 (1v3)', toggle: !!c.single_control_mode_config_boss, a: 'toggle_boss_ctrl' },
							{ l: '一键全开 26 官方武将包（含悟空/魔貂蝉）', r: '点击切换', a: 'enable_hot10' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					} else if (mObj.id === 'stone') {
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:stone', primary: true },
							{ l: '出场人数（几v几）', r: getSubModeLabel('stone'), a: 'submode:stone' },
							{ l: '双将炉石模式', toggle: !!c.double_character_mode_config_stone, a: 'toggle_stone_double' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					} else {
						rows = [
							{ l: '立即进入【' + mObj.full + '】', r: '热切换启动 >', a: 'start_mode:' + mObj.id, primary: true },
							{ l: '玩法与规则配置', r: getSubModeLabel(mObj.id), a: 'submode:' + mObj.id },
							{ l: '一键全开 26 官方武将包（含悟空/魔貂蝉）', r: '点击切换', a: 'enable_hot10' },
							{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' }
						];
					}
				}
			} else if (menuTab === 1) {
				var sec = (items[menuSideIdx] || items[0]).id;
				if (sec === 'appear') {
					head = '外观与十周年手杀主题';
					desc = '所有背景、动态立绘、特效、勾玉与卡背均实时生效，无需重启';
					var masName = '甄姬-才颜双绝';
					for (var m = 0; m < MASCOT_PRESETS.length; m++) if (MASCOT_PRESETS[m].id === activeMascotId) masName = MASCOT_PRESETS[m].name;
					var thName = activeThemeId, hpName = activeHpStyle, cbName = activeCardbackStyle;
					for (var ti2 = 0; ti2 < THEME_LIST.length; ti2++) if (THEME_LIST[ti2].id === activeThemeId) thName = THEME_LIST[ti2].name;
					for (var hi3 = 0; hi3 < HP_STYLES.length; hi3++) if (HP_STYLES[hi3].id === activeHpStyle) hpName = HP_STYLES[hi3].name;
					for (var ci2 = 0; ci2 < CARDBACK_STYLES.length; ci2++) if (CARDBACK_STYLES[ci2].id === activeCardbackStyle) cbName = CARDBACK_STYLES[ci2].name;
					rows = [
						{ l: '界面主题样式', r: thName, a: 'cycle_theme' },
						{ l: '游戏背景桌布 (' + BG_PRESETS.length + '张)', r: curBgShortName(), a: 'cycle_bg' },
						{ l: '体力勾玉样式 (7套)', r: hpName, a: 'cycle_hp' },
						{ l: '牌背纹理样式 (5套)', r: cbName, a: 'cycle_cardback' },
						{ l: '动态桌宠 (' + MASCOT_PRESETS.length + '款' + (_dynServantCount > 0 ? '含15灵宠' : '') + ')', r: masName, a: 'cycle_mascot' },
						{ l: 'Spine 战斗特效等级', r: VFX_LEVEL_NAMES[activeVfxLevel] || '完整特效', a: 'cycle_vfx' }
					];
				} else if (sec === 'skins') {
					var paksSk = typeof __nn.mounted_paks === 'function' ? __nn.mounted_paks() : [];
					var masNameSk = '甄姬-才颜双绝';
					for (var msk = 0; msk < MASCOT_PRESETS.length; msk++) if (MASCOT_PRESETS[msk].id === activeMascotId) masNameSk = MASCOT_PRESETS[msk].name;
					head = _hasDynamicDlc
						? ('实时动态皮肤（已就绪 · ' + (_dynUniqueSkinCount + _dynServantCount) + '套）')
						: '实时动态皮肤（未检测到动皮包）';
					desc = _hasDynamicDlc
						? ('已载入 ' + _dynUniqueSkinCount + ' 款武将动皮 (覆盖 ' + _dynHeroIds.length + ' 将) + ' + _dynServantCount + ' 只动态灵宠，全部 60FPS 实时渲染')
						: '请将 dlc_dynamic_skins.pak 放入 ux0:data/noname/packs/ 后点击「重新扫描资源包」';
					rows = [
						{ l: '自动启用武将实时动皮', toggle: (_hasDynamicDlc && autoDynSkin), a: _hasDynamicDlc ? 'toggle_auto_dyn' : 'rescan_paks' },
						{ l: '浏览 ' + (_dynHeroIds.length || 84) + ' 位实时动皮武将图鉴', r: _hasDynamicDlc ? '直达动皮图鉴 >' : '未挂载动皮包', a: 'open_dyn_gallery', primary: _hasDynamicDlc },
						{ l: '切换动态灵宠桌宠 (' + _dynServantCount + '只灵宠)', r: masNameSk + ' >', a: _dynServantCount > 0 ? 'cycle_servant' : 'cycle_mascot' },
						{ l: '动皮资源包状态', r: _hasDynamicDlc ? '已就绪 (dlc_dynamic_skins.pak)' : ('未找到（仅' + paksSk.length + '个内置包）'), a: null },
						{ l: '扫描外置扩展资源包', r: '立即检测 >', a: 'rescan_paks', primary: !_hasDynamicDlc },
						{ l: '外置扩展覆盖目录', r: 'ux0:data/noname/packs/', a: null }
					];
				} else if (sec === 'general') {
					head = '通用对局设置';
					desc = '调整出牌节奏、手牌排序方式与记牌器';
					var sName = '按类型';
					for (var s2 = 0; s2 < SORT_PRESETS.length; s2++) if (SORT_PRESETS[s2].id === activeSortMode) sName = SORT_PRESETS[s2].name;
					rows = [
						{ l: '对局动画速度', r: c.game_speed || 'vfast', a: 'cycle_speed' },
						{ l: '默认手牌排序', r: sName, a: 'cycle_sort' },
						{ l: '打开实时记牌器', r: '牌堆/弃牌统计 >', a: 'toggle_pile' },
						{ l: 'PS Vita 性能监控 HUD', toggle: !!g.__nnPerfHud, a: 'toggle_perf' },
						{ l: '热重载应用全部配置', r: '立即重启 >', a: 'hot_reload' }
					];
				} else if (sec === 'audio') {
					head = '背景音效与游戏音效';
					desc = '背景音乐 (BGM) 与游戏语音/牌效独立开关及音量调节（实时生效并存档）';
					var bName = activeBgmFile;
					for (var b2 = 0; b2 < BGM_PRESETS.length; b2++) if (BGM_PRESETS[b2].file === activeBgmFile) bName = BGM_PRESETS[b2].name;
					rows = [
						{ l: '背景音效开关 (BGM)', toggle: activeBgmOn, a: 'toggle_bgm_on' },
						{ l: '背景音效音量', r: activeBgmOn ? (activeBgmVol + '%') : '已静音', a: 'cycle_bgm_vol' },
						{ l: '背景音乐曲目 (14首)', r: bName, a: 'cycle_bgm' },
						{ l: '游戏音效开关 (语音/牌效)', toggle: activeSfxOn, a: 'toggle_sfx_on' },
						{ l: '游戏音效音量', r: activeSfxOn ? (activeSfxVol + '%') : '已静音', a: 'cycle_sfx_vol' },
						{ l: '试听当前游戏音效', r: activeSfxOn ? '点击试听 >' : '请先开启游戏音效', a: 'test_sfx' }
					];
				} else {
					head = 'PS Vita 双模操控说明';
					desc = '前屏直接触控 + 物理实体按键全支持';
					rows = [
						{ l: '方向导航', icons: [{ k: 'ico_dpad', w: 20, h: 20 }, { k: 'ico_lstick', w: 20, h: 20 }], r: '手牌 / 目标 / 菜单导航', a: null },
						{ l: '确认 / 取消', icons: [{ k: 'ico_cross', w: 20, h: 20 }, { k: 'ico_circle', w: 20, h: 20 }], r: '选牌确认 / 取消跳过', a: null },
						{ l: '托管 / 详情', icons: [{ k: 'ico_square', w: 20, h: 20 }, { k: 'ico_triangle', w: 20, h: 20 }], r: '智能托管 / 武将详情资料', a: null },
						{ l: '肩键切换', icons: [{ k: 'ico_l', w: 23, h: 18 }, { k: 'ico_r', w: 23, h: 18 }], r: '主动技能 / 翻页 / 切标签', a: null },
						{ l: '系统菜单', icons: [{ k: 'ico_start', w: 34, h: 18 }, { k: 'ico_select', w: 35, h: 18 }], r: '游戏菜单 / 战报日志', a: null },
						{ l: '前屏触控', icons: [{ k: 'ico_touch', w: 24, h: 19 }], r: '点选牌 / 长按详情 / 滑页', a: null }
					];
				}
			} else if (menuTab === 4) {
				var ext = ALL_EXTENSIONS[menuSideIdx] || ALL_EXTENSIONS[0];
				var paks = typeof __nn.mounted_paks === 'function' ? __nn.mounted_paks() : [];
				var extPaks = [];
				for (var epi = 0; epi < paks.length; epi++) {
					var pn = String(paks[epi] || '').replace(/\.pak$/i, '');
					if (pn !== 'core_code' && pn !== 'ui_art' && pn !== 'audio') extPaks.push(pn);
				}
				var pakShort = extPaks.length > 0
					? ('3内置 + ' + extPaks.join(', '))
					: ('仅' + paks.length + '个内置包 (core/ui/audio)');
				if (pakShort.length > 34) pakShort = pakShort.slice(0, 32) + '…';
				if (ext.id === '_dyn_dlc') {
					var masNmE = '甄姬-才颜双绝';
					for (var me2 = 0; me2 < MASCOT_PRESETS.length; me2++) if (MASCOT_PRESETS[me2].id === activeMascotId) masNmE = MASCOT_PRESETS[me2].name;
					head = _hasDynamicDlc
						? ('★ 实时动皮资源包（已就绪 · ' + (_dynUniqueSkinCount + _dynServantCount) + '套）')
						: '☆ 实时动皮资源包（未检测到）';
					desc = _hasDynamicDlc
						? ('已内置/挂载 dlc_dynamic_skins.pak：' + _dynUniqueSkinCount + ' 款武将动皮（覆盖 ' + _dynHeroIds.length + ' 将）+ ' + _dynServantCount + ' 只灵宠')
						: '未检测到 dlc_dynamic_skins.pak，请确认放入 ux0:data/noname/packs/ 后点下方「立即检测」';
					rows = [
						{ l: '自动启用武将实时动皮', toggle: (_hasDynamicDlc && autoDynSkin), a: _hasDynamicDlc ? 'toggle_auto_dyn' : 'rescan_paks' },
						{ l: '浏览 84 位实时动皮武将图鉴', r: _hasDynamicDlc ? '直达动皮图鉴 >' : '未挂载动皮包', a: 'open_dyn_gallery', primary: _hasDynamicDlc },
						{ l: '切换动态灵宠桌宠', r: masNmE + ' >', a: _dynServantCount > 0 ? 'cycle_servant' : 'cycle_mascot' },
						{ l: '扫描外置扩展资源包', r: '立即检测 >', a: 'rescan_paks', primary: !_hasDynamicDlc },
						{ l: '已挂载资源包 (' + paks.length + '个)', r: pakShort || '无', a: null },
						{ l: '外置扩展覆盖目录', r: 'ux0:data/noname/packs/', a: null }
					];
				} else {
					var extOn = (c['extension_' + ext.id + '_enable'] !== false);
					head = ext.name + (extOn ? '（已启用）' : '（已禁用）');
					desc = ext.desc;
					rows = [
						{ l: '启用此扩展模块', toggle: extOn, a: 'toggle_ext:' + ext.id },
						{ l: '应用扩展改动并重载', r: '保存并热重启 >', a: 'hot_reload', primary: true },
						{ l: '动皮外置包状态', r: _hasDynamicDlc ? ('已就绪 (' + (_dynUniqueSkinCount + _dynServantCount) + '套)') : '未检测到', a: _hasDynamicDlc ? 'open_dyn_gallery' : 'rescan_paks' },
						{ l: '已挂载资源包 (' + paks.length + '个)', r: pakShort || '无', a: null },
						{ l: '外置扩展目录', r: 'ux0:data/noname/packs/', a: null }
					];
				}
			} else {
				var osec = (items[menuSideIdx] || items[0]).id;
				if (osec === 'stats') {
					head = '实时引擎与对局状态';
					var totalChars = (nn && nn.lib && nn.lib.character) ? Object.keys(nn.lib.character).length : 0;
					var totalCards = (nn && nn.lib && nn.lib.card) ? Object.keys(nn.lib.card).length : 0;
					desc = 'Scheme A: pocketjs-core Rust + QuickJS-ng + 2048x1344 GPU Atlas';
					rows = [
						{ l: '已加载武将总数', r: totalChars + ' 名（26包已内置）', a: null },
						{ l: '已加载卡牌总数', r: totalCards + ' 种（273十周年卡）', a: null },
						{ l: '性能监控 HUD', toggle: !!g.__nnPerfHud, a: 'toggle_perf' },
						{ l: '返回全屏模式封面', r: '11 模式封面 >', a: 'open_cover' },
						{ l: '退出无名杀', r: '返回桌面', a: 'quit_app' }
					];
				} else if (osec === 'help') {
					head = '手杀左手触控 & 快捷手势';
					desc = '针对 PS Vita 5 英寸多点触控屏深度优化';
					rows = [
						{ l: '长按手牌 (0.4s)', icons: [{ k: 'ico_touch', w: 22, h: 18 }], r: '弹出卡牌规则浮窗', a: null },
						{ l: '>12张手牌滑动', icons: [{ k: 'ico_touch', w: 22, h: 18 }], r: '平滑拖动浏览全部手牌', a: null },
						{ l: '点对手右上角 ?', icons: [{ k: 'ico_touch', w: 22, h: 18 }], r: '循环标记 忠/反/内 身份', a: null },
						{ l: '点右上角牌堆', icons: [{ k: 'ico_touch', w: 22, h: 18 }], r: '呼出双栏实时记牌器', a: null },
						{ l: '点非目标武将', icons: [{ k: 'ico_touch', w: 22, h: 18 }], r: '直达该武将技能详情卡', a: null }
					];
				} else {
					head = '无名杀 PS Vita · 十周年手杀移植版';
					desc = 'libnoname/noname v1.11.7 · 扩展内存 ATTRIBUTE2=12';
					rows = [
						{ l: '上游规则内核', r: 'libnoname v1.11.7 (GPL-3.0)', a: null },
						{ l: 'UI 美学与引擎', r: '十周年手杀图集 + pocketjs', a: null },
						{ l: '内置全量资源', r: '12模式 · 26包 · 9990语音', a: null },
						{ l: '分辨率与帧率', r: '960×544 原生 60 FPS', a: null }
					];
				}
			}
			setText(mListHeadT, head);
			setText(mListDescT, desc);
			if (menuTab === 0 && menuSideIdx > 0) {
				var pmObj = ALL_MODES[menuSideIdx - 1] || ALL_MODES[0];
				/* radius=0 hits pre-baked zero-decode GXM BC3 .gxt fast path! */
				var pmTex = loadVfsTex('image/splash/style1/' + pmObj.id + '.jpg', 0);
				if (pmTex < 0) pmTex = loadVfsTex('image/splash/style1/identity.jpg', 0);
				setVisible(mModeThumbObj, pmTex >= 0);
				if (pmTex >= 0) setImageKey(mModeThumbImg, 'mth:' + pmObj.id, pmTex);
			} else {
				setVisible(mModeThumbObj, false);
			}
			if (menuRightFocus >= rows.length) menuRightFocus = Math.max(0, rows.length - 1);
			for (var ri = 0; ri < mListRows.length; ri++) {
				var rObj = mListRows[ri];
				if (ri < rows.length) {
					var rd = rows[ri];
					setVisible(rObj, true);
					rObj.action = rd.a;
					var isF = (ri === menuRightFocus);
					var bg = rd.primary ? (isF ? 0xf2395e33 : 0xee2e4d2c) : (isF ? 0xee3d2c19 : 0xcc231c16);
					var bc = isF ? 0xffeec464 : (rd.primary ? 0xffa6d87c : 0x55a88a54);
					setBoxColors(rObj, bg, bc, 1);
					var ics = rd.icons;
					if (ics && ics.length > 0) {
						var ix = 14;
						var ic0 = ics[0];
						setRect(rObj.ico1, ix, Math.round((38 - ic0.h) * 0.5), ic0.w, ic0.h);
						setImageKey(rObj.ico1, ic0.k, AT(ic0.k));
						ix += ic0.w;
						if (ics.length > 1) {
							var ic1 = ics[1];
							setPos(rObj.sep, ix + 1, 10);
							setVisible(rObj.sep, true);
							ix += 15;
							setRect(rObj.ico2, ix, Math.round((38 - ic1.h) * 0.5), ic1.w, ic1.h);
							setImageKey(rObj.ico2, ic1.k, AT(ic1.k));
							ix += ic1.w;
						} else {
							setVisible(rObj.sep, false);
							setVisible(rObj.ico2, false);
						}
						setRect(rObj.l, ix + 8, 10, Math.max(80, 266 - ix), 19);
					} else {
						setVisible(rObj.ico1, false);
						setVisible(rObj.sep, false);
						setVisible(rObj.ico2, false);
						setRect(rObj.l, 16, 10, 256, 19);
					}
					setText(rObj.l, rd.l, 0xfff8f0e0);
					if (rd.toggle !== undefined) {
						setText(rObj.r, '');
						setVisible(rObj.togBg, true);
						setBoxColors(rObj.togBg, rd.toggle ? 0xff4ea864 : 0xff3a3128, rd.toggle ? 0xff9ae4a4 : 0x88b49658, 1);
						setPos(rObj.togTh, rd.toggle ? 490 : 466, 10);
						setVisible(rObj.togTh, true);
					} else {
						setVisible(rObj.togBg, false);
						setVisible(rObj.togTh, false);
						setText(rObj.r, rd.r || '', (isF || rd.primary) ? 0xfffff6dc : 0xfff2cc72);
					}
				} else {
					setVisible(rObj, false);
					rObj.action = null;
				}
			}
		} else {
			// Gallery pane (Tab 2 武将 / Tab 3 卡牌)
			var isChar = (menuTab === 2);
			var charMenuList = isChar ? getCharMenuPacks() : ALL_CARD_PACKS;
			var pack = charMenuList[menuSideIdx] || charMenuList[0];
			var isDynVirt = (isChar && pack.id === '_dyn_skins');
			var isOn = isDynVirt ? (_hasDynamicDlc && autoDynSkin) : (isChar ? (enabledChars.indexOf(pack.id) >= 0) : (enabledCards.indexOf(pack.id) >= 0));
			if (isDynVirt) {
				setText(mGalTitleT, _hasDynamicDlc ? ('★ 实时动皮 (' + _dynHeroIds.length + '将)') : '☆ 实时动皮 (未挂载)', _hasDynamicDlc ? 0xff7ee8ff : 0xffb8ab96);
				setText(mGalDescT, pack.desc);
				setImageKey(mGalToggleImg, (_hasDynamicDlc ? isOn : true) ? 'mgt_on' : 'mgt_off', (_hasDynamicDlc ? isOn : true) ? AT('btn_primary') : AT('btn_bg'));
				setText(mGalToggleT, _hasDynamicDlc ? (isOn ? '自动动皮 · 开' : '自动动皮 · 关') : '重新检测动皮');
			} else {
				setText(mGalTitleT, pack.name + (isOn ? ' (已启用)' : ' (未启用)'), isOn ? 0xfff4d280 : 0xffb8ab96);
				setText(mGalDescT, pack.desc);
				setImageKey(mGalToggleImg, isOn ? 'mgt_on' : 'mgt_off', isOn ? AT('btn_primary') : AT('btn_bg'));
				setText(mGalToggleT, isOn ? '已启用 · 关' : '未启用 · 开');
			}

			var list = isChar ? collectPackCharIds(pack.id, nn) : collectPackCardIds(pack.id, nn);
			if (!isDynVirt) {
				setText(mGalDescT, list.length > 0 ? pack.desc : (pack.desc + ' · 开启并点「保存并重启」即刻载入'));
			}
			var maxPg = Math.max(0, Math.ceil(list.length / 8) - 1);
			if (menuGalleryPage > maxPg) menuGalleryPage = maxPg;
			var base = menuGalleryPage * 8;
			var isHeadlessTest = !!(__nn.is_test && __nn.is_test());
			for (var gi2 = 0; gi2 < 8; gi2++) {
				var gc = mGalCards[gi2];
				var id = list[base + gi2];
				if (id) {
					setVisible(gc, true);
					gc.itemId = id;
					gc.itemKind = isChar ? 'char' : 'card';
					if (isChar) {
						var chDef = nn && nn.lib && nn.lib.character && nn.lib.character[id];
						var grp = (chDef && (chDef.group || chDef[1])) || 'qun';
						setVisible(gc.cardImg, false);
						setImageKey(gc.frameImg, 'gf:' + grp, campSpriteForGroup(grp));
						setText(gc.nameT, translateChar(id, nn && nn.get, nn && nn.lib));
						var gTex = loadCharPortrait(id, 0, true);
						if (gTex === -2) setImageKey(gc.portImg, 'gp_pend:' + id, getCardbackTex().tex);
						else setImageKey(gc.portImg, 'gp:' + _skinVersion + ':' + id, gTex);
					} else {
						setVisible(gc.portImg, false);
						setVisible(gc.frameImg, false);
						setText(gc.nameT, (nn && nn.get && nn.get.translation) ? nn.get.translation(id) : id);
						var ca = loadCardArt({ name: id });
						setImageKey(gc.cardImg, ca.key, ca.tex);
					}
				} else {
					setVisible(gc, false);
					gc.itemId = '';
				}
			}
			// Prefetch next page thumbnails asynchronously on Core 1 so flipping pages is instant on Vita!
			if (!isHeadlessTest && typeof __nn.tex_prefetch === 'function' && base + 8 < list.length) {
				for (var np = 0; np < 8 && (base + 8 + np) < list.length; np++) {
					var nid = list[base + 8 + np];
					if (isChar) {
						var nSk = getActiveSkinForHero(nid).skin;
						var nPath = (nSk && nSk.kind === 'dynamic' && nSk.spec && nSk.spec.path)
							? nSk.spec.path
							: ((nSk && nSk.kind === 'static' && nSk.path) ? nSk.path : ('image/character/' + nid + '.jpg'));
						__nn.tex_prefetch(nPath, 1, 0);
					} else {
						var nty = resolveTenYearCardKey({ name: nid });
						__nn.tex_prefetch(nty ? ('image/card_ty/' + nty + '.png') : ('image/card/' + nid + '.jpg'), 1, 0);
					}
				}
			}
			setText(mGalInfoT, '第 ' + (menuGalleryPage + 1) + '/' + (maxPg + 1) + ' 页 · 共 ' + list.length + (isChar ? ' 名武将（点击看详情）' : ' 种卡牌（点击看详情）'));
		}
	}

	function refreshInspectPanel() {
		var nn = g.__noname;
		if (!nn || !nn.game || !nn.lib) return;
		var game = nn.game, lib = nn.lib, get = nn.get;
		var charId = inspectCharId;
		var p = null;
		var hide0 = false, hide1 = false;
		if (!charId) {
			var allP = [];
			if (game.me) allP.push(game.me);
			var rest = (game.players || []).concat(game.dead || []);
			for (var i = 0; i < rest.length; i++) if (rest[i] && rest[i] !== game.me) allP.push(rest[i]);
			if (allP.length === 0) return;
			inspectPlayerIdx = ((inspectPlayerIdx % allP.length) + allP.length) % allP.length;
			p = allP[inspectPlayerIdx];
			var pDeadInsp = !!(p.isDead && p.isDead());
			hide0 = !!(p !== game.me && !pDeadInsp && typeof p.isUnseen === 'function' && p.isUnseen(0));
			hide1 = !!(p !== game.me && !pDeadInsp && typeof p.isUnseen === 'function' && p.isUnseen(1));
			if (!hide0 && p.name1 && p.name1 !== 'unknown') charId = p.name1;
			else if (!hide0 && p.name && p.name !== 'unknown') charId = p.name;
			else if (!hide1 && p.name2 && p.name2 !== 'unknown') charId = p.name2;
			else charId = '';
		}
		inspCurrentPlayer = p;
		var bothHidden = !!(p && hide0 && (!p.name2 || hide1));
		var cname = bothHidden ? '暗置武将' : (translateChar(charId, get, lib) || '未选择');
		var chDef = (!bothHidden && charId && lib.character && lib.character[charId]) || null;
		var grp = bothHidden ? 'unknown' : (((p && p.group && p.group !== 'unknown') ? p.group : '') || (chDef && (chDef.group || chDef[1])) || 'qun');
		var maxHp = (p && p.maxHp) || (chDef && (chDef.maxHp || chDef[2])) || 4;
		var hp = p ? (p.hp | 0) : maxHp;
		var rar = bothHidden ? { key: 'common', tex: AT('rarity_common'), label: '暗置' } : raritySpriteForChar(charId, lib);
		var gci = groupColorInfo(grp);

		var pTex = bothHidden ? getCardbackTex().tex : loadCharPortrait(charId, 0);
		inspCurrentCharId = (!bothHidden && charId) ? charId : '';
		var skInfoInsp = inspCurrentCharId ? getActiveSkinForHero(inspCurrentCharId) : null;
		setImageKey(inspPortImg, bothHidden ? 'ip:cb' : ('ip:' + _skinVersion + ':' + charId), pTex);
		if (skInfoInsp && skInfoInsp.list.length > 1) {
			setVisible(inspSkinObj, true);
			var isDynSk = skInfoInsp.skin.kind === 'dynamic';
			var isStSk = skInfoInsp.skin.kind === 'static';
			var hasAnyDyn = false;
			for (var dci = 0; dci < skInfoInsp.list.length; dci++) if (skInfoInsp.list[dci].kind === 'dynamic') { hasAnyDyn = true; break; }
			var skBtnLbl = isDynSk ? '动皮 ' : (hasAnyDyn ? '含动皮 ' : '换肤 ');
			setText(inspSkinT, skBtnLbl + (skInfoInsp.idx + 1) + '/' + skInfoInsp.list.length, (isDynSk || hasAnyDyn) ? 0xff7ee8ff : (isStSk ? 0xffffe898 : 0xfff5e8cc));
		} else {
			setVisible(inspSkinObj, false);
		}
		setImageKey(inspFrameImg, 'if:' + grp, bothHidden ? AT('camp_empty') : campSpriteForGroup(grp));
		setImageKey(inspRarImg, 'ir:' + rar.key, bothHidden ? -1 : rar.tex);
		setText(inspVertNameT, toVerticalChars(cname, 5));
		var hpShow = Math.min(5, Math.max(0, maxHp));
		for (var h = 0; h < 5; h++) {
			if (h < hpShow) {
				var lost = h >= hp;
				var hti = getHpTex(hp, lost);
				setImageKey(inspHpImgs[h], hti.key, hti.tex);
			} else setVisible(inspHpImgs[h], false);
		}
		setVisible(inspPrevObj, !inspectCharId);
		setVisible(inspNextObj, !inspectCharId);
		setText(inspNameT, cname);
		setBoxColors(inspGrpPillObj, gci.bg, gci.rim, 1);
		setText(inspGrpT, gci.name);
		setText(inspRarT, rar.label);
		setText(inspStatL1, '体力 ' + hp + ' / ' + maxHp, hp <= 1 ? 0xffff7868 : 0xff8ef098);
		if (p) {
			var isDead = p.isDead && p.isDead();
			setText(inspStatL2, '手牌 ' + (p.countCards ? p.countCards('h') : 0) + ' 张 · ' + (isDead ? '阵亡' : '存活'));
			var eqs = p.getCards ? p.getCards('e') : [];
			var eqStr = eqs.length ? eqs.map(function (c) { return get.translation(c.name); }).join('\n') : '暂无装备牌';
			setText(inspStatL3, eqStr);
		} else {
			setText(inspStatL2, (skInfoInsp && skInfoInsp.list.length > 1) ? ('皮肤:' + skInfoInsp.skin.label) : '图鉴资料模式');
			setText(inspStatL3, _hasDynamicDlc ? ('内置1722高清皮肤\n内置' + (_dynUniqueSkinCount + _dynServantCount) + '套实时动皮') : '内置1722高清皮肤\n支持外置动皮扩展包');
		}

		// Populate skills (merge live player skills + primary/secondary character definitions & resolve dynamic/mode translations!)
		function resolveSkillInfoText(sid, pl) {
			var rawInfo = '';
			if (get && typeof get.skillInfoTranslation === 'function') {
				try { rawInfo = get.skillInfoTranslation(sid, pl) || ''; } catch (e) {}
			}
			if (!rawInfo && lib && lib.translate) {
				rawInfo = lib.translate[sid + '_info'] || lib.translate[sid + '_append'] || '';
			}
			return stripHtml(rawInfo);
		}
		var skList = [];
		var skSeen = Object.create(null);
		function pushSkArr(arr) {
			if (!Array.isArray(arr)) return;
			for (var k = 0; k < arr.length; k++) {
				var s0 = arr[k];
				if (s0 && !skSeen[s0]) { skSeen[s0] = 1; skList.push(s0); }
			}
		}
		if (!bothHidden) {
			if (p && typeof p.getSkills === 'function' && (!hide0 && !hide1)) {
				try { pushSkArr(p.getSkills(null, false, false)); } catch (e) {}
			}
			if (chDef) pushSkArr(Array.isArray(chDef.skills) ? chDef.skills : chDef[3]);
			if (p && !hide1 && p.name2 && p.name2 !== charId && lib.character && lib.character[p.name2]) {
				var chDef2 = lib.character[p.name2];
				pushSkArr(Array.isArray(chDef2.skills) ? chDef2.skills : chDef2[3]);
			}
		}
		var visSkills = [];
		for (var s = 0; s < skList.length; s++) {
			var sid = skList[s];
			if (!sid) continue;
			var sInfo = resolveSkillInfoText(sid, p);
			var sName = (lib.translate && lib.translate[sid]) || '';
			if (sName && sInfo) visSkills.push({ id: sid, name: stripHtml(sName), info: sInfo });
		}
		inspCurrentSkillId = visSkills.length > 0 ? visSkills[0].id : (skList[0] || '');
		// True zero-truncation multi-line pagination across ALL skills (fits up to 9 lines directly, or 8 lines/page with clean paging button!)
		var allSkillLines = [];
		for (var vi = 0; vi < visSkills.length; vi++) {
			var skObj = visSkills[vi];
			allSkillLines.push({ txt: '【' + skObj.name + '】', isHead: true });
			var wrapped = wrapCjkLines(skObj.info, 33, 99);
			for (var wl = 0; wl < wrapped.length; wl++) allSkillLines.push({ txt: wrapped[wl], isHead: false });
		}
		if (allSkillLines.length === 0) {
			var emptySkMsg = bothHidden
				? '该角色主副将均为暗置状态，亮将后可查看技能。'
				: (!chDef && inspectCharId
					? '该武将所属扩展包尚未启用，请在「武将」菜单开启对应武将包后查看完整技能；当前可按 □ 预览与切换全部动皮/高清皮肤。'
					: '该武将暂无公开技能描述。');
			var wrappedEmpty = wrapCjkLines(emptySkMsg, 33, 4);
			for (var ew = 0; ew < wrappedEmpty.length; ew++) allSkillLines.push({ txt: wrappedEmpty[ew], isHead: false });
		}
		var perPageLines = allSkillLines.length <= 9 ? 9 : 8;
		var skPages = Math.max(1, Math.ceil(allSkillLines.length / perPageLines));
		inspSkillPage = ((inspSkillPage % skPages) + skPages) % skPages;
		var lineStart = inspSkillPage * perPageLines;
		for (var sl2 = 0; sl2 < inspSkillLines.length; sl2++) {
			var entryL = (sl2 < perPageLines && (lineStart + sl2) < allSkillLines.length) ? allSkillLines[lineStart + sl2] : null;
			setText(inspSkillLines[sl2], entryL ? entryL.txt : '', (entryL && entryL.isHead) ? 0xffffe89c : 0xffeae4d8);
		}
		setVisible(inspSkillPageObj, skPages > 1);
		if (skPages > 1) setText(inspSkillPageT, '第 ' + (inspSkillPage + 1) + '/' + skPages + ' 页 >');

		// Focused hand card summary
		var hs = (game.me && game.me.getCards) ? game.me.getCards('h')[focusHandIdx] : null;
		if (!inspectCharId && hs && hs.name) {
			setText(inspCardTitleT, '【当前聚焦手牌】' + get.translation(hs.name) + ' ' + suitSymbol(hs.suit) + cardNumStr(hs.number));
			var ci3 = wrapCjkLines((lib.translate && lib.translate[hs.name + '_info']) || '标准牌面效果。', 38, 2);
			setText(inspCardLines[0], ci3[0] || '');
			setText(inspCardLines[1], (skInfoInsp && skInfoInsp.list.length > 1) ? ('当前皮肤：' + skInfoInsp.skin.label + '（按 □ 或点上方按钮即时切换）') : (ci3[1] || ''));
		} else {
			setText(inspCardTitleT, (skInfoInsp && skInfoInsp.list.length > 1) ? ('【当前皮肤】' + skInfoInsp.skin.label + '（共 ' + skInfoInsp.list.length + ' 款，支持即时换肤）') : '【十周年手杀图鉴】全量 26 武将包 · 12 模式 · 1,722 高清皮肤');
			setText(inspCardLines[0], '点击右上角「试听技能语音」可随时播放原声；按 □ 或点「换肤」切换皮肤');
			setText(inspCardLines[1], _hasDynamicDlc ? ('已内置 ' + (_dynUniqueSkinCount + _dynServantCount) + ' 套实时 60FPS 动皮（' + _dynUniqueSkinCount + ' 款武将动皮覆盖 ' + _dynHeroIds.length + ' 将 + ' + _dynServantCount + ' 只灵宠桌宠）') : '将 dlc_dynamic_skins.pak 放入 ux0:data/noname/packs/ 即可解锁动态皮肤');
		}
	}

	function previewInspectorSkillAudio(game, lib) {
		if (!game) return;
		var who = inspectCharId || inspCurrentPlayer || game.me;
		if (inspCurrentSkillId && typeof game.trySkillAudio === 'function') {
			var list = [];
			if (typeof game.parseSkillAudio === 'function') {
				try { list = game.parseSkillAudio(inspCurrentSkillId, who) || []; } catch (e) { list = []; }
			}
			var hasAny = false;
			for (var i = 0; i < list.length; i++) {
				var p = String(list[i] || '');
				var rel = p.indexOf('audio/') === 0 ? p : ('audio/' + p);
				if (rel.slice(-4) !== '.mp3') rel += '.mp3';
				if (__nn.vfs_exists && __nn.vfs_exists(rel)) { hasAny = true; break; }
			}
			if (hasAny) {
				try { game.trySkillAudio(inspCurrentSkillId, who, true, true); } catch (e) {}
				return;
			}
		}
		if (inspCurrentSkillId && typeof game.playAudio === 'function') {
			var skInfo = lib && lib.skill && lib.skill[inspCurrentSkillId];
			var baseAud = (skInfo && typeof skInfo.audio === 'string') ? skInfo.audio : inspCurrentSkillId;
			if (__nn.vfs_exists('audio/skill/' + baseAud + '1.mp3')) {
				game.playAudio('skill', baseAud + '1');
				return;
			}
			if (__nn.vfs_exists('audio/skill/' + baseAud + '.mp3')) {
				game.playAudio('skill', baseAud);
				return;
			}
		}
		if (typeof game.playAudio === 'function') game.playAudio('effect', 'equip1');
	}

	function openInspectorForPlayer(targetP, game) {
		var allP = [];
		if (game && game.me) allP.push(game.me);
		var list = ((game && game.players) || []).concat((game && game.dead) || []);
		for (var i = 0; i < list.length; i++) if (list[i] && list[i] !== (game && game.me)) allP.push(list[i]);
		var foundIdx = 0;
		for (var j = 0; j < allP.length; j++) if (allP[j] === targetP) { foundIdx = j; break; }
		closeAllOverlays();
		inspectCharId = '';
		inspectReturnToMenu = false;
		inspSkillPage = 0;
		inspectOpen = true;
		inspectPlayerIdx = foundIdx;
		setVisible(inspectPanelObj, true);
		refreshInspectPanel();
	}
	function openInspectorForGalleryChar(charId) {
		inspectCharId = charId;
		inspectReturnToMenu = true;
		inspSkillPage = 0;
		inspectOpen = true;
		setVisible(inspectPanelObj, true);
		refreshInspectPanel();
	}

	function cardTypeMeta(typeId, subId) {
		if (typeId === 'basic')  return { name: '基本牌',   bg: 0xdd7a4c1c, rim: 0xffe6b05c, col: 0xffffe69c };
		if (typeId === 'delay')  return { name: '延时锦囊', bg: 0xdd5c2a78, rim: 0xffd08ef8, col: 0xffdfb0ff };
		if (typeId === 'trick')  return { name: '锦囊牌',   bg: 0xdd1c5a78, rim: 0xff7ad4ff, col: 0xff8ee4ff };
		if (typeId === 'equip') {
			var sn = subId === 'equip1' ? '武器牌' : (subId === 'equip2' ? '防具牌' : (subId === 'equip3' ? '防御马' : (subId === 'equip4' ? '进攻马' : (subId === 'equip5' ? '宝物牌' : '装备牌'))));
			return { name: sn, bg: 0xdd1e6642, rim: 0xff7ae4a8, col: 0xff8ef2b8 };
		}
		return { name: '特殊牌', bg: 0xdd4c3c2c, rim: 0xffcaa668, col: 0xfff0d8a8 };
	}
	function previewCardInspectAudio(cardId) {
		var nn = g.__noname;
		if (!cardId) return;
		var sGain = (typeof g.__nnSfxGain === 'number') ? g.__nnSfxGain : 1.0;
		if (sGain <= 0) return;
		var v255 = Math.max(1, Math.min(255, Math.round(220 * sGain)));
		if (__nn.vfs_exists('audio/card/male/' + cardId + '.mp3')) {
			if (nn && nn.game && typeof nn.game.playAudio === 'function') nn.game.playAudio('card', 'male', cardId);
			else __nn.audio_play('audio/card/male/' + cardId + '.mp3', 0, v255);
			return;
		}
		if (__nn.vfs_exists('audio/card/female/' + cardId + '.mp3')) {
			if (nn && nn.game && typeof nn.game.playAudio === 'function') nn.game.playAudio('card', 'female', cardId);
			else __nn.audio_play('audio/card/female/' + cardId + '.mp3', 0, v255);
			return;
		}
		playEffectSfx('equip1', 195);
	}
	function refreshCardInspectPanel() {
		var nn = g.__noname;
		var lib = nn && nn.lib, get = nn && nn.get;
		if (!cardInspList || cardInspList.length === 0) return;
		cardInspIdx = ((cardInspIdx % cardInspList.length) + cardInspList.length) % cardInspList.length;
		var cid = cardInspList[cardInspIdx];
		cardInspCurId = cid;
		var cDef = (lib && lib.card && lib.card[cid]) || {};
		var cname = (get && typeof get.translation === 'function' ? stripHtml(get.translation(cid)) : '') || (lib && lib.translate && stripHtml(lib.translate[cid])) || cid;
		var tMeta = cardTypeMeta(cDef.type || 'basic', cDef.subtype || '');
		var ca = loadCardArt({ name: cid });
		setImageKey(cardInspArtImg, 'ci:' + ca.key, ca.tex);
		setText(cardInspNameT, cname);
		setBoxColors(cardInspTypePillObj, tMeta.bg, tMeta.rim, 1);
		setText(cardInspTypeT, tMeta.name);
		setText(cardInspPackT, (cardInspPackName || '标准牌堆').slice(0, 5));
		setText(cardInspStatL1, '类别：' + tMeta.name, tMeta.col);
		setText(cardInspStatL2, '牌堆：' + (cardInspPackName || '标准牌堆'));

		// Count occurrences & suit distribution in current live card list (`lib.card.list`)
		var cntTot = 0, scSp = 0, scHe = 0, scDi = 0, scCl = 0;
		var cList = (lib && lib.card && Array.isArray(lib.card.list)) ? lib.card.list : [];
		for (var i = 0; i < cList.length; i++) {
			var it = cList[i];
			if (it && it[2] === cid) {
				cntTot++;
				if (it[0] === 'spade') scSp++;
				else if (it[0] === 'heart') scHe++;
				else if (it[0] === 'diamond') scDi++;
				else if (it[0] === 'club') scCl++;
			}
		}
		if (cntTot > 0) {
			setText(cardInspStatL3, '当前牌堆共 ' + cntTot + ' 张\n♠' + scSp + '  ♥' + scHe + '\n♦' + scDi + '  ♣' + scCl);
		} else {
			setText(cardInspStatL3, '图鉴资料预览\n开启所属牌堆后\n即可在对局中出现');
		}

		// Full zero-truncation card effect description (+ append notes if any!)
		var rawDesc = (lib && lib.translate && (lib.translate[cid + '_info'] || lib.translate[cid + '_append'])) || '该卡牌暂无详细文字说明。';
		var appendDesc = (lib && lib.translate && lib.translate[cid + '_info'] && lib.translate[cid + '_append']) ? stripHtml(lib.translate[cid + '_append']) : '';
		var fullDesc = stripHtml(rawDesc) + (appendDesc ? ('\n' + appendDesc) : '');
		var allLines = [{ txt: '【' + cname + ' · 卡牌效果】', isHead: true }];
		var paras = fullDesc.split('\n');
		for (var pi = 0; pi < paras.length; pi++) {
			var seg = paras[pi].trim();
			if (!seg) continue;
			var wr = wrapCjkLines(seg, 33, 99);
			for (var wi = 0; wi < wr.length; wi++) allLines.push({ txt: wr[wi], isHead: false });
		}
		var perPg = allLines.length <= 9 ? 9 : 8;
		var cPages = Math.max(1, Math.ceil(allLines.length / perPg));
		cardInspPage = ((cardInspPage % cPages) + cPages) % cPages;
		var lStart = cardInspPage * perPg;
		for (var l = 0; l < cardInspLines.length; l++) {
			var ent = (l < perPg && (lStart + l) < allLines.length) ? allLines[lStart + l] : null;
			setText(cardInspLines[l], ent ? ent.txt : '', (ent && ent.isHead) ? 0xffffe89c : 0xffeae4d8);
		}
		setVisible(cardInspPageObj, cPages > 1);
		if (cPages > 1) setText(cardInspPageT, '第 ' + (cardInspPage + 1) + '/' + cPages + ' 页 >');

		// Bottom tactical metadata box (attack range / equip slot / target rules)
		var tags = [];
		if (cDef.distance && cDef.distance.attackFrom) tags.push('攻击范围 ' + (1 - cDef.distance.attackFrom));
		if (cDef.distance && cDef.distance.globalFrom) tags.push('计算距离 ' + cDef.distance.globalFrom);
		if (cDef.distance && cDef.distance.globalTo)   tags.push('防距 +' + cDef.distance.globalTo);
		if (cDef.enable === false) tags.push('被动响应牌');
		else if (cDef.type === 'trick') tags.push('出牌阶段主动锦囊');
		else if (cDef.type === 'delay') tags.push('判定区延时锦囊');
		else if (cDef.type === 'equip') tags.push('装备区永久生效');
		else tags.push('基础核心牌');
		setText(cardInspTipTitleT, '【卡牌属性】' + tMeta.name + ' · ' + tags.join(' · ') + '  (' + (cardInspIdx + 1) + '/' + cardInspList.length + ')');
		setText(cardInspTipL1, '点击右侧「试听卡牌语音」或按 × 可试听原声牌音；按 ←/→ 或点右下按钮浏览本牌堆');
		setText(cardInspTipL2, '所属牌堆：' + (cardInspPackName || '标准牌堆') + ' · 可在左侧勾选启用/停用该牌堆');
	}
	function openCardInspector(cardId, list, packName) {
		cardInspList = (Array.isArray(list) && list.length > 0) ? list.slice() : [cardId];
		var idx = cardInspList.indexOf(cardId);
		cardInspIdx = idx >= 0 ? idx : 0;
		cardInspPackName = packName || '';
		cardInspPage = 0;
		cardInspectOpen = true;
		setVisible(cardInspPanelObj, true);
		refreshCardInspectPanel();
	}
	g.__nnOpenCardInspector = openCardInspector;

	function refreshPilePanel() {
		var nn = g.__noname;
		if (!nn || !nn.ui || !nn.get) return;
		var ui = nn.ui, get = nn.get;
		var pileNodes = (ui.cardPile && ui.cardPile.childNodes) ? ui.cardPile.childNodes : [];
		var discNodes = (ui.discardPile && ui.discardPile.childNodes) ? ui.discardPile.childNodes : [];
		setText(pileTab0T, '牌堆 (' + pileNodes.length + ')', pileTab === 0 ? 0xfffff4d2 : 0xffcbbda4);
		setText(pileTab1T, '弃牌 (' + discNodes.length + ')', pileTab === 1 ? 0xfffff4d2 : 0xffcbbda4);
		setBoxColors(pileTab0Obj, pileTab === 0 ? 0xf048341c : 0xcc241d17, pileTab === 0 ? 0xffeec464 : 0x77b49658, 1);
		setBoxColors(pileTab1Obj, pileTab === 1 ? 0xf048341c : 0xcc241d17, pileTab === 1 ? 0xffeec464 : 0x77b49658, 1);

		var src = pileTab === 0 ? pileNodes : discNodes;
		var cSha = 0, cShan = 0, cTao = 0, cJiu = 0, cWuxie = 0, cTrick = 0, cDelay = 0, cEquip = 0;
		var sSp = 0, sHe = 0, sCl = 0, sDi = 0;
		for (var i = 0; i < src.length; i++) {
			var c = src[i];
			if (!c || !c.name) continue;
			if (c.suit === 'spade') sSp++; else if (c.suit === 'heart') sHe++;
			else if (c.suit === 'club') sCl++; else if (c.suit === 'diamond') sDi++;
			if (c.name === 'sha') cSha++;
			else if (c.name === 'shan') cShan++;
			else if (c.name === 'tao') cTao++;
			else if (c.name === 'jiu') cJiu++;
			else if (c.name === 'wuxie') cWuxie++;
			else {
				var tp = get.type ? get.type(c) : '';
				if (tp === 'equip') cEquip++;
				else if (tp === 'delay') cDelay++;
				else cTrick++;
			}
		}
		var vals = [cSha, cShan, cTao, cJiu, cWuxie, cTrick, cDelay, cEquip];
		for (var k = 0; k < 8; k++) setText(pileTiles[k], String(vals[k]));
		setText(pileSuitRow[0], '♠ ' + sSp);
		setText(pileSuitRow[1], '♥ ' + sHe);
		setText(pileSuitRow[2], '♣ ' + sCl);
		setText(pileSuitRow[3], '♦ ' + sDi);
		setText(pileFooterT, '红 ' + (sHe + sDi) + ' · 黑 ' + (sSp + sCl) + ' · 点外侧或');
	}

	function logAccentForLine(txt) {
		if (!txt) return { bar: 0x00000000, fg: 0xffd0cab8 };
		if (txt.indexOf('发动') >= 0) return { bar: 0xffe8b448, fg: 0xffffe8a4 };
		if (txt.indexOf('伤害') >= 0 || txt.indexOf('失去') >= 0 || txt.indexOf('阵亡') >= 0) return { bar: 0xffe4483c, fg: 0xffffc0b8 };
		if (txt.indexOf('摸了') >= 0 || txt.indexOf('获得') >= 0 || txt.indexOf('回复') >= 0) return { bar: 0xff52d878, fg: 0xffa8f2b8 };
		if (txt.indexOf('判定') >= 0) return { bar: 0xffb474ff, fg: 0xffdec4ff };
		if (txt.indexOf('使用') >= 0 || txt.indexOf('装备') >= 0) return { bar: 0xff58b4ff, fg: 0xffeef4ff };
		return { bar: 0xff78808e, fg: 0xffd8d2c6 };
	}

	function refreshLogPanel() {
		var nn = g.__noname;
		// Upstream `game.log` prepends newest entries at index 0 (`insertBefore(node, firstChild)`) of `ui.sidebar` (ALL modes, never auto-cleared!)
		// and `ui.arenalog`. Prefer `ui.sidebar`, fallback to `ui.arenalog`, and read forward from `logScrollOff` so newest entries ALWAYS stay at top!
		var sideLog = (nn && nn.ui && nn.ui.sidebar && nn.ui.sidebar.childNodes) ? nn.ui.sidebar.childNodes : [];
		var arenaLog = (nn && nn.ui && nn.ui.arenalog && nn.ui.arenalog.childNodes) ? nn.ui.arenalog.childNodes : [];
		var rawSrc = sideLog.length >= arenaLog.length ? sideLog : arenaLog;
		var cleanLines = [];
		for (var ci = 0; ci < rawSrc.length; ci++) {
			var n0 = rawSrc[ci];
			var s0 = n0 ? stripHtml(n0.textContent || '') : '';
			if (s0) cleanLines.push(s0);
		}
		var total = cleanLines.length;
		logTotalEntries = total;
		setText(logCountT, '共 ' + total + ' 条');
		var maxOff = Math.max(0, total - LOG_ROWS);
		if (logScrollOff < 0) logScrollOff = 0;
		if (logScrollOff > maxOff) logScrollOff = maxOff;
		// `cleanLines[0]` is newest -> `idx = logScrollOff + i` places newest at top and scrolls toward older history!
		for (var i = 0; i < LOG_ROWS; i++) {
			var idx = logScrollOff + i;
			var txt = (idx >= 0 && idx < total) ? cleanLines[idx] : '';
			var row = logRows[i];
			if (txt) {
				var ac = logAccentForLine(txt);
				setBoxColors(row.bar, ac.bar);
				setText(row.t, txt.slice(0, 44), ac.fg);
			} else {
				setBoxColors(row.bar, 0x00000000);
				setText(row.t, i === 0 ? '暂无战报记录' : '', 0xff989288);
			}
		}
		var trackH = 344;
		var thumbH = total <= LOG_ROWS ? trackH : Math.max(36, Math.round((LOG_ROWS / total) * trackH));
		var thumbY = 8 + (maxOff > 0 ? Math.round((logScrollOff / maxOff) * (trackH - thumbH)) : 0);
		setRect(logThumbObj, 693, thumbY, 6, thumbH);
	}

	function sumPlayerStat(p) {
		var dmg = 0, dmged = 0, gain = 0, play = 0, kill = 0;
		var st = (p && Array.isArray(p.stat)) ? p.stat : [];
		for (var i = 0; i < st.length; i++) {
			var s = st[i];
			if (!s) continue;
			if (typeof s.damage === 'number') dmg += s.damage;
			if (typeof s.damaged === 'number') dmged += s.damaged;
			if (typeof s.gain === 'number') gain += s.gain;
			if (typeof s.kill === 'number') kill += s.kill;
			if (s.card && typeof s.card === 'object') {
				for (var ck in s.card) if (typeof s.card[ck] === 'number') play += s.card[ck];
			}
		}
		return { dmg: dmg, dmged: dmged, gain: gain, play: play, kill: kill };
	}

	function showOverOverlay(result, nn) {
		var game = nn && nn.game, get = nn && nn.get, lib = nn && nn.lib, _status = nn && nn._status;
		var isWin = result === true;
		var isLose = result === false;
		var titleStr = isWin ? '战斗胜利' : (isLose ? '战斗失败' : (typeof result === 'string' && result ? stripHtml(result) : '战斗结束'));
		setText(overTitleT, titleStr, isWin ? 0xffffe580 : (isLose ? 0xffff8070 : 0xffe8dcc0));
		setBoxColors(overPanelBoxObj, undefined, isWin ? 0xffe4b84c : (isLose ? 0xffd85448 : 0xaa9c7e48), 1);

		var alive = (game && Array.isArray(game.players)) ? game.players : [];
		var dead = (game && Array.isArray(game.dead)) ? game.dead : [];
		var me = game && game.me;
		var rNum = (game && game.roundNumber) ? game.roundNumber : 1;
		var subParts = ['第 ' + rNum + ' 轮', '存活 ' + alive.length + '/' + (alive.length + dead.length) + ' 人'];
		if (me && me.name) {
			var idTr = (get && get.translation && me.identity) ? get.translation(me.identity) : '';
			subParts.push('己方：' + translateChar(me.name, get, lib) + (idTr ? ('(' + idTr + ')') : ''));
		}
		if (_status && typeof _status.coin === 'number' && _status.coin > 0) {
			subParts.push('获得 ' + Math.ceil(_status.coin) + ' 金');
		}
		setText(overSubT, subParts.join('  ·  '));

		// Populate authentic upstream 7-column settlement table (alive rows bright, dead rows dimmed 50% like upstream!)
		var allRows = [];
		for (var ai = 0; ai < alive.length; ai++) allRows.push({ p: alive[ai], dead: false });
		for (var di = 0; di < dead.length; di++) allRows.push({ p: dead[di], dead: true });
		for (var ri = 0; ri < OVER_ROW_CAP; ri++) {
			var ro = overRows[ri];
			if (ri < allRows.length && allRows[ri].p) {
				var ent = allRows[ri];
				var p = ent.p;
				var isMeRow = (p === me);
				setVisible(ro, true);
				setBoxColors(ro, isMeRow ? 0xaa302514 : ((ri % 2 === 0) ? 0x551a1612 : 0x2812100d));
				setBoxColors(ro.bar, isMeRow ? 0xffe8b448 : (ent.dead ? 0x44605a52 : 0x00000000));
				setImageKey(ro.idImg, 'oid:' + (p.identity || 'u'), idSpriteForRole(p.identity || 'unknown'));
				var pNm = translateChar(p.name, get, lib) || '未知';
				if (isMeRow) pNm += ' (我)';
				var st = sumPlayerStat(p);
				var hCnt = (typeof p.countCards === 'function') ? p.countCards('h') : 0;
				var fgMain = ent.dead ? 0xff8a8478 : (isMeRow ? 0xfffff0b8 : 0xfff5eedc);
				var fgNum  = ent.dead ? 0xff7e786e : 0xffeae4d6;
				setText(ro.nameT, pNm.slice(0, 11), fgMain);
				setText(ro.dmgT, String(st.dmg), ent.dead ? fgNum : (st.dmg > 0 ? 0xffffa090 : fgNum));
				setText(ro.dmgedT, String(st.dmged), ent.dead ? fgNum : (st.dmged > 0 ? 0xffffce8c : fgNum));
				setText(ro.gainT, String(st.gain), ent.dead ? fgNum : 0xffa0ecb4);
				setText(ro.playT, String(st.play), ent.dead ? fgNum : 0xff9cd8ff);
				setText(ro.killT, String(st.kill), ent.dead ? fgNum : (st.kill > 0 ? 0xffffe880 : fgNum));
				setText(ro.handT, ent.dead ? (hCnt + '张·亡') : (hCnt + '张'), ent.dead ? 0xff987872 : 0xffe8dfc8);
			} else {
				setVisible(ro, false);
			}
		}
		closeAllOverlays();
		overOpen = true;
		setVisible(overPanelObj, true);
		playEffectSfx(isWin ? 'win' : (isLose ? 'lose' : 'tie'), 205);
	}

	function closeAllOverlays() {
		var wasOpen = menuOpen || inspectOpen || cardInspectOpen || logOpen || pileOpen || overOpen || allyHandOpen;
		menuOpen = false; inspectOpen = false; cardInspectOpen = false; logOpen = false; pileOpen = false; overOpen = false; allyHandOpen = false;
		allyPeekPlayer = null;
		logDragActive = false; logDragScrollbar = false; logDragMoved = false;
		inspectCharId = ''; inspectReturnToMenu = false; inspSkillPage = 0;
		cardInspPage = 0; cardInspCurId = '';
		setVisible(menuPanelObj, false);
		setVisible(inspectPanelObj, false);
		setVisible(cardInspPanelObj, false);
		setVisible(logPanelObj, false);
		setVisible(pilePanelObj, false);
		setVisible(overPanelObj, false);
		setVisible(allyHandObj, false);
		if (systemBarOpen) setSystemBarOpen(false);
		hideCardTooltip();
		_hudDirty = true;
		if (wasOpen && typeof __nn.gc_hint === 'function') __nn.gc_hint();
	}

	function sortHumanHandNow(nn) {
		if (!nn || !nn.game || !nn.game.me || !nn.ui || !nn.ui.sortCard) return;
		try {
			var hs = nn.game.me.getCards('h');
			if (hs && hs.length > 1) {
				var fn = nn.lib && nn.lib.sort && nn.lib.sort[activeSortMode];
				if (typeof fn === 'function') {
					hs.sort(fn);
					var box = nn.game.me.node && nn.game.me.node.handcards1;
					if (box && box.childNodes) {
						for (var i = 0; i < hs.length; i++) box.appendChild(hs[i]);
					}
				}
			}
		} catch (e) {}
	}

	// ============================================================================
	// 11. Upstream Noname Live Hook Installer (VFX + Flying Cards + Skill Banner + Victory)
	// ============================================================================
	var hooksInstalled = false;
	function installUpstreamHooks(nn) {
		if (hooksInstalled || !nn || !nn.game || !nn.lib || !nn.lib.element || !nn.lib.element.Player) return;
		hooksInstalled = true;
		var PProto = nn.lib.element.Player.prototype;
		var game = nn.game;

		function cardVfxKey(card) {
			if (!card || !card.name) return '';
			var nm = card.name;
			if (nm === 'sha') {
				var nat = card.nature ? String(card.nature) : '';
				if (nat.indexOf('fire') >= 0) return 'huosha';
				if (nat.indexOf('thunder') >= 0) return 'leisha';
				if (nat.indexOf('ice') >= 0) return 'bingsha';
				return (card.suit === 'heart' || card.suit === 'diamond') ? 'hongsha' : 'heisha';
			}
			if (nm === 'shuiyanqijunx' || nm === 'shuiyanqijuny') return 'shuiyan';
			if (nm === 'caochuanjiejian') return 'caochuan';
			if (nm === 'shushangkaihua') return 'shushang';
			if (nm === 'zhijizhibi') return 'zhiji';
			if (nm === 'zhulutianxia') return 'zhulu';
			if (nm === 'baiyin') return 'baiyinshizi';
			if (nm === 'qilin') return 'qilingong';
			if (VFX_SPECS[nm]) return nm;
			return '';
		}

		if (typeof PProto.$throw === 'function') {
			var origThrow = PProto.$throw;
			PProto.$throw = function (cards) {
				try {
					var arr = Array.isArray(cards) ? cards : (cards ? [cards] : []);
					var src = playerCenter(this);
					var pLbl = translateChar(this.name, nn.get, nn.lib).slice(0, 4);
					var ev = nn._status && nn._status.event;
					var verb = (ev && (ev.name === 'respond' || ev.name === 'chooseToRespond')) ? '打出' : ((ev && ev.name === 'discard') ? '弃置' : '使用');
					var firstTgt = (ev && ev.targets && ev.targets.length > 0) ? ev.targets[0] : null;
					for (var i = 0; i < arr.length; i++) {
						var c0 = arr[i];
						if (c0 && cardPlayMeta) {
							cardPlayMeta.set(c0, { x: src.x, y: src.y, player: this, label: pLbl ? (pLbl + ' ' + verb) : '', ts: __nn.now() });
						}
						if (i < 3) {
							var vk = cardVfxKey(c0);
							if (vk) {
								var spec0 = VFX_SPECS[vk];
								if (vk === 'wanjian') {
									spawnSpineVfx('wanjian_card', 480, 336, 1.0, null, c0);
									spawnSpineVfx('wanjian', 480, 248, 1.0, null, null);
									triggerFxShake(4.2, 340);
								} else if (vk === 'nanman') {
									spawnSpineVfx('nanman', 480, 246, 1.0, null, null);
									triggerFxShake(5.0, 380);
								} else if (spec0 && spec0.global) {
									spawnSpineVfx(vk, 480, 248, 1.0, null, null);
								} else if ((vk === 'lebu' || vk === 'bingliang' || vk === 'shandian' || vk === 'du') && firstTgt) {
									var tc = playerCenter(firstTgt);
									spawnSpineVfx(vk, tc.x, tc.y, 1.0, firstTgt, null);
								} else if (vk === 'du') {
									spawnSpineVfx('du', src.x, src.y, 1.0, this, null);
								} else if (vk === 'shan' || vk === 'tao' || vk === 'jiu' || vk === 'wuxie' ||
								           vk === 'bagua' || vk === 'renwang' || vk === 'baiyinshizi' ||
								           vk === 'tengjiafy' || vk === 'tengjiars' || vk === 'qinglong' ||
								           vk === 'hanbing' || vk === 'zhuge' || vk === 'fangtian' ||
								           vk === 'qilingong' || vk === 'zhangba' || vk === 'cixiong' ||
								           vk === 'guanshi' || vk === 'qinggang' || vk === 'guding' || vk === 'zhuque' ||
								           vk === 'jinhe' || vk === 'numa' || vk === 'nvzhuang' ||
								           vk === 'wufengjian' || vk === 'yajiaoqiang' || vk === 'yinfengjia' || vk === 'zheji') {
									if (vk === 'shan') spawnHitFx(this, 5);
									else if (vk === 'jiu') spawnHitFx(this, 6);
									else if (vk === 'wuxie') spawnHitFx(this, 7);
									spawnSpineVfx(vk, src.x, src.y, 1.0, this, null);
								} else {
									// Center played-card VFX: anchored cleanly to the played card's bottom edge!
									if (vk === 'tiesuo') playEffectSfx('old_link', 180);
									if (vk === 'juedou' && firstTgt && firstTgt !== this) {
										spawnSlashBeam(firstTgt, this);
									}
									spawnSpineVfx(vk, 480, 336, 1.0, null, c0);
								}
							}
						}
					}
					if (ev && ev.targets && ev.targets.length > 0 && arr.length > 0) {
						for (var ti = 0; ti < Math.min(3, ev.targets.length); ti++) {
							if (ev.targets[ti] && ev.targets[ti] !== this) {
								spawnSlashBeam(this, ev.targets[ti]);
							}
						}
					}
				} catch (e) {}
				_hudDirty = true;
				return origThrow.apply(this, arguments);
			};
		}
		if (typeof PProto.$draw === 'function') {
			var origDraw = PProto.$draw;
			PProto.$draw = function (num) {
				try {
					var n = typeof num === 'number' ? Math.min(3, num) : 1;
					var dst = playerCenter(this);
					for (var i = 0; i < n; i++) spawnFlyCard(845, 57, dst.x + (i - (n - 1) * 0.5) * 14, dst.y, null, true);
				} catch (e) {}
				_hudDirty = true;
				return origDraw.apply(this, arguments);
			};
		}
		if (typeof PProto.$gain2 === 'function') {
			var origGain2 = PProto.$gain2;
			PProto.$gain2 = function (cards) {
				try {
					var arr = Array.isArray(cards) ? cards : (cards ? [cards] : []);
					var dst = playerCenter(this);
					for (var i = 0; i < Math.min(2, arr.length); i++) spawnFlyCard(480 + (i - 0.5) * 26, 248, dst.x, dst.y, arr[i], false);
				} catch (e) {}
				_hudDirty = true;
				return origGain2.apply(this, arguments);
			};
		}
		if (typeof PProto.$give === 'function') {
			var origGive = PProto.$give;
			PProto.$give = function (cards, target) {
				try {
					var src = playerCenter(this), dst = playerCenter(target);
					spawnFlyCard(src.x, src.y, dst.x, dst.y, null, true);
				} catch (e) {}
				_hudDirty = true;
				return origGive.apply(this, arguments);
			};
		}
		if (typeof PProto.$damage === 'function') {
			var origDmg = PProto.$damage;
			PProto.$damage = function (source) {
				try {
					var ev = nn._status && nn._status.event;
					var nat = (ev && ev.nature) ? String(ev.nature) : '';
					var dmgNum = (ev && typeof ev.num === 'number' && ev.num > 0) ? ev.num : 1;
					var isFire = nat.indexOf('fire') >= 0;
					var isThunder = nat.indexOf('thunder') >= 0;
					var isIce = nat.indexOf('ice') >= 0;
					var hKind = isFire ? 2 : (isThunder ? 3 : (isIce ? 8 : 1));
					spawnHitFx(this, hKind);
					triggerSeatShake(this, dmgNum >= 2 ? 6.5 : 4.2);
					if (dmgNum >= 2 || isThunder) triggerFxShake(dmgNum >= 2 ? 5.2 : 3.4, 280);
					spawnSeatFlash(this, (isThunder || isIce) ? 'glow_blue' : 'glow_red');
					var dst = playerCenter(this);
					spawnSpineVfx('shouji', dst.x, dst.y, dmgNum >= 2 ? 1.15 : 1.0, this);
					if (isThunder && ev && ev.card && ev.card.name === 'shandian') {
						spawnSpineVfx('shandian', dst.x, dst.y, 1.0, this);
					}
					spawnElementParticles(dst.x, dst.y, isFire ? 'fire' : (isThunder ? 'thunder' : (isIce ? 'ice' : 'blood')), dmgNum >= 2 ? 16 : 10);
					// Iron-Chain elemental conduction arcs jumping across all linked seats!
					var selfLinked = (typeof this.isLinked === 'function') ? !!this.isLinked() : !!(this.classList && (this.classList.contains('linked') || this.classList.contains('linked2')));
					if (selfLinked && (isFire || isThunder) && game && game.players) {
						var prevChain = this;
						for (var ci = 0; ci < game.players.length; ci++) {
							var cp = game.players[ci];
							if (cp && cp !== this && !cp.isDead() && ((typeof cp.isLinked === 'function' && cp.isLinked()) || (cp.classList && (cp.classList.contains('linked') || cp.classList.contains('linked2'))))) {
								spawnConductionArc(prevChain, cp, isFire);
								prevChain = cp;
							}
						}
					}
					if (source && source !== this) spawnSlashBeam(source, this);
					var elemTag = isFire ? '火' : (isThunder ? '雷' : (isIce ? '冰' : ''));
					var fgCol = isFire ? 0xffffa03c : (isThunder ? 0xff7ce2ff : (isIce ? 0xff9ef0ff : 0xffff5848));
					spawnCallout(this, '-' + dmgNum, 0, fgCol, 'hp_low', elemTag);
				} catch (e) {}
				_hudDirty = true;
				return origDmg.apply(this, arguments);
			};
		}
		if (typeof PProto.$loseHp === 'function') {
			var origLoseHp = PProto.$loseHp;
			PProto.$loseHp = function () {
				try {
					var ev = nn._status && nn._status.event;
					var lNum = (ev && typeof ev.num === 'number' && ev.num > 0) ? ev.num : 1;
					spawnHitFx(this, 7);
					triggerSeatShake(this, 3.8);
					var dst = playerCenter(this);
					spawnElementParticles(dst.x, dst.y, 'venom', 10);
					spawnCallout(this, '-' + lNum, 0, 0xffd8b4ff, 'hp_lost', '流');
				} catch (e) {}
				_hudDirty = true;
				return origLoseHp.apply(this, arguments);
			};
		}
		if (typeof PProto.changeHujia === 'function') {
			var origHujia = PProto.changeHujia;
			PProto.changeHujia = function (num) {
				try {
					var n = (typeof num === 'number') ? num : 1;
					spawnHitFx(this, 9);
					var dst = playerCenter(this);
					spawnElementParticles(dst.x, dst.y, n < 0 ? 'gold' : 'ice', 10);
					if (n < 0) playEffectSfx('hujia_damage', 190);
					spawnCallout(this, (n > 0 ? '+' : '') + n, 0, n > 0 ? 0xff98e6ff : 0xffffd878, 'hujia_shield', '甲');
				} catch (e) {}
				_hudDirty = true;
				return origHujia.apply(this, arguments);
			};
		}
		if (typeof PProto.$compare === 'function') {
			var origCmp = PProto.$compare;
			PProto.$compare = function (card1, target, card2) {
				try {
					spawnSpineVfx('pindian', 480, 240, 1.0, null, null);
					if (target && target !== this) {
						spawnSlashBeam(this, target);
						spawnSlashBeam(target, this);
					}
				} catch (e) {}
				return origCmp.apply(this, arguments);
			};
		}
		if (typeof PProto.$compareMultiple === 'function') {
			var origCmpM = PProto.$compareMultiple;
			PProto.$compareMultiple = function (card1, targets) {
				try {
					spawnSpineVfx('pindian', 480, 240, 1.0, null, null);
					if (Array.isArray(targets)) {
						for (var ci = 0; ci < Math.min(3, targets.length); ci++) {
							if (targets[ci] && targets[ci] !== this) spawnSlashBeam(this, targets[ci]);
						}
					}
				} catch (e) {}
				return origCmpM.apply(this, arguments);
			};
		}
		function triggerChainConductionFrom(srcP, isFire) {
			if (!srcP || !game || !game.players) return;
			var selfLinked = (typeof srcP.isLinked === 'function') ? !!srcP.isLinked() : !!(srcP.classList && (srcP.classList.contains('linked') || srcP.classList.contains('linked2')));
			if (!selfLinked) return;
			var prevChain = srcP;
			for (var ci = 0; ci < game.players.length; ci++) {
				var cp = game.players[ci];
				if (cp && cp !== srcP && !cp.isDead() && ((typeof cp.isLinked === 'function' && cp.isLinked()) || (cp.classList && (cp.classList.contains('linked') || cp.classList.contains('linked2'))))) {
					spawnConductionArc(prevChain, cp, isFire);
					prevChain = cp;
				}
			}
		}
		if (typeof PProto.$fire === 'function') {
			var origFire = PProto.$fire;
			PProto.$fire = function () {
				try {
					spawnHitFx(this, 2);
					var dst = playerCenter(this);
					spawnElementParticles(dst.x, dst.y, 'fire', 12);
					triggerChainConductionFrom(this, true);
				} catch (e) {}
				return origFire.apply(this, arguments);
			};
		}
		if (typeof PProto.$thunder === 'function') {
			var origThunder = PProto.$thunder;
			PProto.$thunder = function () {
				try {
					spawnHitFx(this, 3);
					var dst = playerCenter(this);
					spawnElementParticles(dst.x, dst.y, 'thunder', 12);
					triggerChainConductionFrom(this, false);
				} catch (e) {}
				return origThunder.apply(this, arguments);
			};
		}
		if (typeof PProto.$recover === 'function') {
			var origRec = PProto.$recover;
			PProto.$recover = function () {
				try {
					var ev = nn._status && nn._status.event;
					var recNum = (ev && typeof ev.num === 'number' && ev.num > 0) ? ev.num : 1;
					spawnHitFx(this, 4);
					spawnSeatFlash(this, 'glow_blue');
					var dst = playerCenter(this);
					spawnSpineVfx('zhiliao', dst.x, dst.y, 1.0, this);
					spawnCallout(this, '+' + recNum, 0, 0xff68ff9a, 'hp_high', '');
				} catch (e) {}
				return origRec.apply(this, arguments);
			};
		}
		if (typeof PProto.$die === 'function') {
			var origDie = PProto.$die;
			PProto.$die = function () {
				try {
					var dst = playerCenter(this);
					spawnSpineVfx('zhenwang', dst.x, dst.y, 1.0, this);
					spawnSpineVfx('jisha', 480, 248, 1.0, null);
					triggerFxShake(6.5, 420);
					spawnElementParticles(dst.x, dst.y, 'blood', 16);
					playEffectSfx('kill_effect_sound', 200);
				} catch (e) {}
				return origDie.apply(this, arguments);
			};
		}
		if (typeof PProto.$judge === 'function') {
			var origJudge = PProto.$judge;
			PProto.$judge = function () {
				try {
					var dst = playerCenter(this);
					spawnSpineVfx('panding', dst.x, dst.y, 1.0, this);
				} catch (e) {}
				return origJudge.apply(this, arguments);
			};
		}
		if (typeof PProto.logSkill === 'function') {
			var origLogSkill = PProto.logSkill;
			PProto.logSkill = function (name, targets) {
				try {
					var sk = Array.isArray(name) ? name[0] : name;
					triggerSkillCutIn(this, sk, nn.get, nn.lib);
					if (targets) {
						var ts = Array.isArray(targets) ? targets : [targets];
						for (var i = 0; i < Math.min(2, ts.length); i++) {
							if (ts[i] && ts[i] !== this) spawnSlashBeam(this, ts[i]);
						}
					}
				} catch (e) {}
				return origLogSkill.apply(this, arguments);
			};
		}
		if (typeof PProto.chat === 'function') {
			var origChat = PProto.chat;
			PProto.chat = function (str) {
				try {
					var fullMsg = translateChar(this.name, nn.get, nn.lib) + '：' + stripHtml(str);
					placeSpeechBubbleFor(this, fullMsg, 2400);
				} catch (e) {}
				return origChat.apply(this, arguments);
			};
		}
		if (typeof game.over === 'function') {
			var origOver = game.over;
			game.over = function (result) {
				var r = origOver.apply(this, arguments);
				try { showOverOverlay(result, nn); } catch (e) {}
				return r;
			};
		}
	}

	// ============================================================================
	// 12. Live Shousha Frame Synchronization (`syncFromNoname`)
	// ============================================================================
	var seatGuessedId = Object.create(null);
	var focusHandIdx = 0;
	var handOffset = 0;
	var totalHandCount = 0;
	var focusSeatIdx = -1;
	var battleZone = 0; // 0=hand, 1=target/board, 2=skill, 3=equip, 4=ctrl (L/R cycle for full Vita button playability!)
	var focusSkillIdx = 0;
	var focusEquipIdx = 0;
	var focusCtrlIdx = 0;
	var focusDlgIdx = 0;
	var chessCursorIdx = 0;
	var stoneCursorRow = 0;
	var stoneCursorCol = 0;
	var _dlgQRef = null, _dlgQParentLen = -1, _dlgQContentLen = -1, _dlgQBtnLen = -1, _dlgQMode = '';
	var _dlgQDomBtns = null, _dlgQStoneDecks = null, _dlgQBrawlPacks = null, _dlgQBrawlStart = null, _dlgQCtrlNodes = null;
	var _filtDlgRef = null, _filtRawLen = -1, _filtGrp = '';
	var _hudDirty = true;
	var _inputWarmFrames = 0;
	var _lastFullSyncMs = -9999;
	var _handAnimActive = false;
	var _tableAnimActive = false;
	var _sigEv = null, _sigStep = -1, _sigPhase = null, _sigPaused = false;
	var _sigDlg = null, _sigPile = -1, _sigHand = -1, _sigCtrl = -1, _sigConf = -1, _sigArena = -1, _sigSelC = -1, _sigSelT = -1, _sigSelB = -1;
	var lastDlgPageCount = 0;
	var lastDlgCols = 6;
	var dlgPage = 0;
	var lastDlgRef = null;
	var activeDlgCount = 0;
	var dlgIsInteractive = false;
	var _filteredDlgBtns = [];
	var _orderingCount = 0;
	var matchStartMs = __nn.now();

	// Resolve active dialog including `dialog.noopen = true` & `.bosscharacter` / `characterDialog` modals attached directly to `ui.window` (Boss 自由选将!), plus dual `ev.dialog1` (Chess leaderView).
	function isDialogUsable(d) {
		if (!d || typeof d !== 'object') return false;
		if (d.classList && d.classList.contains('removing')) return false;
		if (d.style && d.style.display === 'none') return false;
		if (d.parentNode && (d.noopen || typeof d.getCurrentCapt === 'function' || (d.classList && d.classList.contains('bosscharacter')))) {
			return true;
		}
		if (d.classList && d.classList.contains('hidden')) return false;
		return true;
	}
	function resolveActiveDialog(ui, ev) {
		if (ev && ev.dialog1 && ev.dialog1.parentNode && isDialogUsable(ev.dialog1) &&
			ev.dialog1.buttons && ev.dialog1.buttons.length > 0) {
			return ev.dialog1;
		}
		if (ev && ev.dialog && ev.dialog.parentNode && typeof ev.dialog.getCurrentCapt === 'function' && isDialogUsable(ev.dialog)) {
			return ev.dialog;
		}
		if (ui && ui.dialog && (!ui.dialogs || ui.dialogs.indexOf(ui.dialog) >= 0) && isDialogUsable(ui.dialog)) {
			return ui.dialog;
		}
		if (ev && ev.dialog && ev.dialog.parentNode && isDialogUsable(ev.dialog)) {
			return ev.dialog;
		}
		return null;
	}

	function syncShoushaSeat(sObj, p, isFocused, nowMs, nn) {
		var game = nn.game, lib = nn.lib, get = nn.get, _status = nn._status;
		sObj.player = p;
		if (!p) { setVisible(sObj, false); setVisible(sObj.seatNumObj, false); return; }
		setVisible(sObj, true);
		setVisible(sObj.seatNumObj, true);

		// Seat Chinese numeral (`一..八`)
		var sIdx = (p.seatNum && p.seatNum >= 1 && p.seatNum <= 8) ? (p.seatNum - 1) : (game.players ? Math.max(0, game.players.indexOf(p)) : 0);
		setText(sObj.seatNumObj.t, SEAT_CN[sIdx % 8] || '');

		var hasName1 = !!(p.name1 && p.name1 !== 'unknown');
		var hasName2 = !!(p.name2 && p.name2 !== 'unknown');
		var isEmpty = (!p.name || p.name === 'unknown') && !hasName1 && !hasName2;
		var seatMode = (lib && lib.config && lib.config.mode) || 'identity';
		if (isEmpty) {
			setVisible(sObj.portImg, false); setVisible(sObj.port1Img, false); setVisible(sObj.port2Img, false);
			setVisible(sObj.splitLineObj, false);
			setVisible(sObj.unseenTag0, false); setVisible(sObj.unseenTag1, false);
			setImageKey(sObj.frameImg, 'empty', AT('camp_empty'));
			setText(sObj.nameT, '');
			for (var h0 = 0; h0 < 5; h0++) setVisible(sObj.hpImgs[h0], false);
			setVisible(sObj.hpNumObj, false); setVisible(sObj.shieldImg, false); setVisible(sObj.shieldTObj, false);
			setVisible(sObj.hcBoxObj, false);
			setVisible(sObj.flipImg, false); setVisible(sObj.chainImg, false); setVisible(sObj.deadImg, false);
			for (var e0 = 0; e0 < 5; e0++) {
				setVisible(sObj.equipBars[e0], false);
				sObj.equipBars[e0].cardObj = null;
			}
			for (var m0 = 0; m0 < 3; m0++) setVisible(sObj.markBadges[m0], false);
			setVisible(sObj.peekBoxObj, false);
			for (var j0 = 0; j0 < 3; j0++) setVisible(sObj.judgeImgs[j0], false);
			// Identity badge still shown on unpicked `game.me` or `zhu`
			var showId = (p === game.me || p.identityShown || p.identity === 'zhu') ? p.identity : 'unknown';
			setImageKey(sObj.idImg, 'id:' + seatMode + ':' + showId, idSpriteForRole(showId, seatMode));
			setVisible(sObj.glowImg, false);
			return;
		}

		setVisible(sObj.hcBoxObj, true);
		var isDead = !!(p.isDead && p.isDead());
		var nm0 = hasName1 ? p.name1 : p.name;
		var isDouble = !!(hasName2 && p.name2 !== nm0);
		var isUnseen0 = !!(typeof p.isUnseen === 'function' && p.isUnseen(0));
		var isUnseen1 = !!(typeof p.isUnseen === 'function' && p.isUnseen(1));
		var showHalf0 = (p === game.me || isDead || !isUnseen0);
		var showHalf1 = (p === game.me || isDead || !isUnseen1);
		var allUnseen = !showHalf0 && (!isDouble || !showHalf1);
		var grp = (p.group && p.group !== 'unknown') ? p.group : '';
		if (!grp && p === game.me && nm0 && lib.character && lib.character[nm0]) {
			grp = lib.character[nm0].group || lib.character[nm0][1] || 'qun';
		}
		if (allUnseen || !grp) {
			setImageKey(sObj.frameImg, 'camp:empty', AT('camp_empty'));
		} else {
			setImageKey(sObj.frameImg, 'camp:' + grp, campSpriteForGroup(grp));
		}

		var seatCb = getCardbackTex();
		if (isDouble) {
			setVisible(sObj.portImg, false);
			if (showHalf0 && nm0 && nm0 !== 'unknown') {
				var p1t = loadCharPortraitCropped(nm0, true);
				if (p1t === -2) setImageKey(sObj.port1Img, 'p1_pend:' + nm0, seatCb.tex);
				else setImageKey(sObj.port1Img, 'p1:' + _skinVersion + ':' + nm0, p1t);
			} else setImageKey(sObj.port1Img, 'p1cb:' + seatCb.key, seatCb.tex);
			if (showHalf1 && p.name2 && p.name2 !== 'unknown') {
				var p2t = loadCharPortraitCropped(p.name2, true);
				if (p2t === -2) setImageKey(sObj.port2Img, 'p2_pend:' + p.name2, seatCb.tex);
				else setImageKey(sObj.port2Img, 'p2:' + _skinVersion + ':' + p.name2, p2t);
			} else setImageKey(sObj.port2Img, 'p2cb:' + seatCb.key, seatCb.tex);
			setVisible(sObj.splitLineObj, true);
			// Show subtle `暗` corner badges on own unrevealed Guozhan primary/deputy halves
			setVisible(sObj.unseenTag0, p === game.me && !isDead && isUnseen0);
			setVisible(sObj.unseenTag1, p === game.me && !isDead && isUnseen1);
		} else {
			setVisible(sObj.port1Img, false); setVisible(sObj.port2Img, false); setVisible(sObj.splitLineObj, false);
			if (showHalf0 && nm0 && nm0 !== 'unknown') {
				var pt0 = loadCharPortrait(nm0, 0, true);
				if (pt0 === -2) setImageKey(sObj.portImg, 'p_pend:' + nm0, seatCb.tex);
				else setImageKey(sObj.portImg, 'p:' + _skinVersion + ':' + nm0, pt0);
			} else setImageKey(sObj.portImg, 'pcb:' + seatCb.key, seatCb.tex);
			setVisible(sObj.unseenTag0, p === game.me && !isDead && isUnseen0);
			setVisible(sObj.unseenTag1, false);
		}

		// Vertical general name in carved left strip (strictly masks unseen Guozhan halves!)
		var dispName = '';
		if (isDouble) {
			var n0Txt = (showHalf0 && nm0 && nm0 !== 'unknown') ? translateChar(nm0, get, lib).slice(0, 2) : '暗';
			var n1Txt = (showHalf1 && p.name2 && p.name2 !== 'unknown') ? translateChar(p.name2, get, lib).slice(0, 2) : '暗';
			dispName = (n0Txt === '暗' && n1Txt === '暗') ? '暗置' : (n0Txt + n1Txt);
		} else {
			dispName = (showHalf0 && nm0 && nm0 !== 'unknown') ? translateChar(nm0, get, lib) : '暗置';
		}
		setText(sObj.nameT, toVerticalChars(dispName, 4));

		// Stacked 3D jade HP magatamas inside carved left strip (supports 7 HP styles AND Guozhan .5 half-HP!)
		var rawMaxHp = Number(p.maxHp);
		var rawHp = Number(p.hp);
		var maxHp = isFinite(rawMaxHp) ? Math.max(0, rawMaxHp) : 0;
		var hp = isFinite(rawHp) ? Math.max(0, rawHp) : 0;
		var hasHalfHp = ((hp % 1) !== 0) || ((maxHp % 1) !== 0);
		var isAliveZeroHp = (!isDead && hp <= 0 && maxHp > 0);
		if (maxHp <= 5 && !hasHalfHp && !isAliveZeroHp) {
			setVisible(sObj.hpNumObj, false);
			for (var hi = 0; hi < 5; hi++) {
				if (hi < maxHp) {
					var lost = hi >= hp;
					var hti = getHpTex(hp, lost);
					setImageKey(sObj.hpImgs[hi], hti.key, hti.tex);
				} else setVisible(sObj.hpImgs[hi], false);
			}
		} else {
			for (var hi2 = 0; hi2 < 5; hi2++) setVisible(sObj.hpImgs[hi2], false);
			setVisible(sObj.hpNumObj, true);
			var hpStr = hasHalfHp ? (Math.round(hp * 10) / 10) : (hp | 0);
			var maxHpStr = hasHalfHp ? (Math.round(maxHp * 10) / 10) : (maxHp | 0);
			setText(sObj.hpNumObj.t, hpStr + '\n/\n' + maxHpStr, isAliveZeroHp ? 0xffff5448 : (hp <= 2 ? 0xffff7868 : 0xff9cf5a4));
		}
		var hujia = p.hujia | 0;
		setVisible(sObj.shieldImg, hujia > 0);
		setVisible(sObj.shieldTObj, hujia > 0);
		if (hujia > 0) {
			var shTop = (maxHp <= 5 && !hasHalfHp) ? (sObj._h - 34 - Math.max(0, maxHp) * 12 - 15) : (sObj._h - 84);
			var shX = Math.max(2, Math.round((Math.round(sObj._w * 0.181) - 14) * 0.5));
			setPos(sObj.shieldImg, shX, shTop);
			setPos(sObj.shieldTObj, shX, shTop + 1);
			setText(sObj.shieldTObj.t, String(hujia));
		}

		// Hand count shield
		var hCnt = typeof p.countCards === 'function' ? p.countCards('h') : 0;
		setText(sObj.handT, String(hCnt));

		// Circular identity seal (or Identity Guesser on unrevealed opponents!)
		var idKey = 'unknown';
		if (p === game.me || p.identityShown || isDead || p.identity === 'zhu') {
			idKey = p.identity || 'unknown';
		} else {
			var gk = p.playerid || ('seat_' + sObj.seatIdx);
			if (seatGuessedId[gk]) idKey = seatGuessedId[gk];
		}
		if (seatMode === 'guozhan') {
			// In Guozhan, faction is carried by the camp frame; hide misleading identity seal once revealed
			setVisible(sObj.idImg, allUnseen);
			if (allUnseen) setImageKey(sObj.idImg, 'id:unknown', AT('id_unknown'));
		} else {
			setImageKey(sObj.idImg, 'id:' + seatMode + ':' + idKey, idSpriteForRole(idKey, seatMode));
		}

		// Outer glow aura: red damage flash / dying pulse > drunk (jiu) / orange selected/focused > blue active turn / selectable!
		var isSel = !!(p.classList && p.classList.contains('selected'));
		var isCan = !!(p.classList && p.classList.contains('selectable'));
		var isTurn = (_status.currentPhase === p);
		var isDying = !isDead && ((typeof p.isDying === 'function' && p.isDying()) || (typeof p.hp === 'number' && p.hp <= 0) || !!(p.classList && p.classList.contains('dying')));
		var hasJiu = !isDead && ((typeof p.hasSkill === 'function' && (p.hasSkill('jiu') || p.hasSkill('jiu_skill'))) || !!(p.classList && p.classList.contains('jiu')));
		var baseGlowKey = '';
		if (isDying) baseGlowKey = 'glow_red';
		else if (isSel || isFocused || hasJiu) baseGlowKey = 'glow_orange';
		else if (isCan || isTurn) baseGlowKey = 'glow_blue';
		sObj._baseGlowKey = baseGlowKey;
		var flashGlow = '';
		for (var fi = seatFlashes.length - 1; fi >= 0; fi--) {
			if (seatFlashes[fi].until <= nowMs) seatFlashes.splice(fi, 1);
			else if ((sObj === meSeat && seatFlashes[fi].idx === 99) || seatFlashes[fi].idx === sObj.seatIdx) {
				flashGlow = seatFlashes[fi].glow;
			}
		}
		var effGlow = flashGlow || baseGlowKey;
		if (effGlow) setImageKey(sObj.glowImg, effGlow, AT(effGlow));
		else setVisible(sObj.glowImg, false);

		// Chain (`isLinked()` supports BOTH `linked` and modern `linked2`!), Flip (`isTurnedOver()`), Out (`isOut()`), Death stamp
		var isLinked = !isDead && ((typeof p.isLinked === 'function')
			? !!p.isLinked()
			: !!(p.classList && (p.classList.contains('linked') || p.classList.contains('linked2'))));
		var isTurned = !isDead && ((typeof p.isTurnedOver === 'function')
			? !!p.isTurnedOver()
			: !!(p.classList && p.classList.contains('turnedover')));
		var isOut = !isDead && ((typeof p.isOut === 'function')
			? !!p.isOut()
			: !!(p.classList && p.classList.contains('out')));
		if (sObj._linkedPlayer !== p) {
			sObj._linkedPlayer = p;
			sObj._wasLinked = isLinked;
		} else if (isLinked !== sObj._wasLinked) {
			sObj._wasLinked = isLinked;
			if (isLinked) {
				playEffectSfx('old_link', 185);
				// Smooth 280ms left-to-right iron chain lock-in slide cleanly inside portrait window (`ui/tie_suo.png`!)
				var lCampW = Math.round(sObj._w * 0.181);
				var lEndX = lCampW - 1;
				B.setF32(sObj.chainImg.id, P.INSET_L, lEndX - 18);
				B.animate(sObj.chainImg.id, P.INSET_L, lEndX, 280, P.EASE_OUT);
				sObj.chainImg._x = lEndX;
			} else {
				playEffectSfx('link_clear', 170);
			}
		}
		setVisible(sObj.chainImg, isLinked);
		setVisible(sObj.flipImg, isTurned || isOut);
		if (isDead) setImageKey(sObj.deadImg, 'dead:' + seatMode + ':' + (p.identity || p.group || 'e'), deadSpriteForPlayer(p, seatMode));
		else setVisible(sObj.deadImg, false);

		// Judge zone icons (乐 / 兵 / 闪电)
		var jCards = typeof p.getCards === 'function' ? p.getCards('j') : [];
		for (var ji = 0; ji < 3; ji++) {
			var jc = jCards[ji];
			if (jc && jc.name) {
				var jk = jc.name.indexOf('bing') >= 0 ? 'bingliang' : (jc.name.indexOf('shan') >= 0 ? 'shandian' : 'lebu');
				setImageKey(sObj.judgeImgs[ji], jk, AT(jk));
			} else setVisible(sObj.judgeImgs[ji], false);
		}

		// Authentic 5-slot Ten-Year ivory-parchment `equip_bar.png` strips on ALL seats (including `meSeat` interactively!)
		var eCards = typeof p.getCards === 'function' ? p.getCards('e') : [];
		var isMeS = (sObj === meSeat);
		var eShow = Math.min(5, eCards.length);
		if (isMeS && focusEquipIdx >= eShow) focusEquipIdx = Math.max(0, eShow - 1);
		for (var ebi = 0; ebi < 5; ebi++) {
			var ebO = sObj.equipBars[ebi];
			if (ebi < eShow) {
				var ec2 = eCards[ebi];
				ebO.cardObj = ec2;
				var isRedEq = (ec2.suit === 'heart' || ec2.suit === 'diamond');
				var eqNm = ((get && get.translation) ? get.translation(ec2.name) : ec2.name).slice(0, 4);
				var eqTxt = suitSymbol(ec2.suit) + cardNumStr(ec2.number) + (eqNm.length <= 3 ? ' ' : '') + eqNm;
				setVisible(ebO, true);
				if (isMeS) {
					var eqSel = !!(ec2.classList && ec2.classList.contains('selected'));
					var eqCan = !!(ec2.classList && ec2.classList.contains('selectable'));
					var eqFoc = (battleZone === 3 && ebi === focusEquipIdx);
					var eqRim = eqSel ? 0xffffd858 : (eqFoc ? 0xff58e0ff : (eqCan ? 0xff38b8ff : 0xcc6b4430));
					setImageKey(ebO.img, (eqSel || eqCan) ? 'eq_hi' : 'eq_bar', (eqSel || eqCan) ? AT('button') : AT('equip_bar'));
					setBoxColors(ebO, undefined, eqRim, (eqSel || eqCan || eqFoc) ? 2 : 1);
					setBoxColors(ebO.acc, eqSel ? 0xffffd858 : (eqCan ? 0xff38b8ff : (isRedEq ? 0xffc8241c : 0xff7a5832)));
				} else {
					setImageKey(ebO.img, 'eq_bar', AT('equip_bar'));
					setBoxColors(ebO, undefined, 0xcc6b4430, 1);
					setBoxColors(ebO.acc, isRedEq ? 0xffc8241c : 0xff6e5234);
				}
				setText(ebO.t, eqTxt, isRedEq ? 0xffb81414 : 0xff16100c);
			} else {
				setVisible(ebO, false);
				ebO.cardObj = null;
			}
		}

		// Authentic hexagonal carved bronze `player_mark.png` crests (supports numeric, Array, expansion marks, Guozhan 珠联璧合/阴阳鱼, plus 濒死/酒/离场 status tags!)
		var markEntries = [];
		if (isDying) markEntries.push('濒死');
		if (hasJiu && markEntries.length < 3) markEntries.push('酒');
		if (isOut && markEntries.length < 3) markEntries.push('离场');
		if (p.marks) {
			for (var mk in p.marks) {
				if (!p.marks[mk]) continue;
				var cleanMt = '';
				if (mk === 'zhulianbihe_mark') cleanMt = '珠联';
				else if (mk === 'yinyang_mark') cleanMt = '阴阳';
				else if (mk === 'xianqu_mark') cleanMt = '先驱';
				else {
					var mt = (get && get.translation) ? get.translation(mk) : mk;
					cleanMt = stripHtml(mt);
					if (!cleanMt || cleanMt === 'invisible' || _MARK_ASCII_RE.test(cleanMt)) continue;
				}
				var mc = '';
				var stVal = p.storage ? p.storage[mk] : undefined;
				if (typeof stVal === 'number') mc = stVal;
				else if (Array.isArray(stVal) && stVal.length > 0) mc = stVal.length;
				else if (typeof p.getExpansions === 'function') {
					var exps = p.getExpansions(mk);
					if (Array.isArray(exps) && exps.length > 0) mc = exps.length;
				}
				markEntries.push(cleanMt.slice(0, mc !== '' ? 2 : 3) + mc);
				if (markEntries.length >= 3) break;
			}
		}
		// Authentic Ten-Year bronze `player_mark` hand-peek badge `[👁 N]` (proper seat child z-order, skips scan if 0 cards!)
		var peekCards = (!isMeS && !isDead && hCnt > 0 && !stoneBoardActive && !chessBoardActive && game && game.me)
			? getPlayerVisibleHandCards(p, game.me, nn) : null;
		var showPeek = !!(peekCards && peekCards.length > 0);
		if (showPeek) {
			setVisible(sObj.peekBoxObj, true);
			setImageKey(sObj.peekBoxObj.img, 'peek_eye:' + _skinVersion, loadVfsTex('js/ico_peek_eye.png', 0));
			setText(sObj.peekBoxObj.t, String(peekCards.length));
		} else {
			setVisible(sObj.peekBoxObj, false);
		}
		var markBaseY = showPeek ? 47 : 26;
		for (var mbi = 0; mbi < 3; mbi++) {
			var mbO = sObj.markBadges[mbi];
			if (mbi < markEntries.length) {
				setPos(mbO, sObj._w - 48, markBaseY + mbi * 21);
				setVisible(mbO, true);
				setText(mbO.t, markEntries[mbi]);
			} else {
				setVisible(mbO, false);
			}
		}

		// Auto-hide expired skill pop (seat recoil shakes are driven once per frame in tickFastAnims!)
		if (sObj.skPopObj._vis && sObj.skPopObj.until <= nowMs) setVisible(sObj.skPopObj, false);
	}

	var _MARK_ASCII_RE = /^[a-zA-Z0-9_:\-\s]+$/;
	var _lastPerfHudMs = -9999;
	function updatePerfHud(nowMs) {
		var showPerf = !!g.__nnPerfHud || ((__nn.input_buf[19] | 0) !== 0);
		setVisible(perfHudObj, showPerf);
		if (!showPerf || typeof __nn.perf_stats !== 'function') return;
		/* 4 Hz HUD refresh (saves 112 pk_set_text/s UTF-8 shaping calls when overlay is open!) */
		var tNow = typeof nowMs === 'number' ? nowMs : __nn.now();
		if ((tNow - _lastPerfHudMs) < 250) return;
		_lastPerfHudMs = tNow;
		var ps = __nn.perf_stats();
		var fps = ps[0] > 0.1 ? (1000.0 / ps[0]) : 60.0;
		setText(perfHudL1, 'FPS ' + fps.toFixed(1) + ' | JS ' + ps[1].toFixed(1) + 'ms | Taffy ' + ps[2].toFixed(1) + 'ms | DC ' + ps[4]);
		setText(perfHudL2, 'LRU ' + ps[5] + '/384 | Font ' + ps[6] + '/' + ps[7] + ' | VRAM ' + (ps[9] / 1024).toFixed(1) + 'MB');
	}

	var _allSeatsRef = null;
	function tickFastAnims(nowMs) {
		if (!_allSeatsRef) {
			_allSeatsRef = [meSeat];
			for (var as0 = 0; as0 < MAX_OPP_SEATS; as0++) _allSeatsRef.push(seatPool[as0]);
		}
		if (seatFlashes.length > 0) {
			var anyExpired = false;
			for (var sfi = seatFlashes.length - 1; sfi >= 0; sfi--) {
				if (seatFlashes[sfi].until <= nowMs) {
					seatFlashes.splice(sfi, 1);
					anyExpired = true;
				}
			}
			if (anyExpired) {
				for (var sgi = 0; sgi < _allSeatsRef.length; sgi++) {
					var sg = _allSeatsRef[sgi];
					if (!sg || !sg._vis) continue;
					var activeFg = '';
					for (var fj = 0; fj < seatFlashes.length; fj++) {
						if ((sg === meSeat && seatFlashes[fj].idx === 99) || seatFlashes[fj].idx === sg.seatIdx) {
							activeFg = seatFlashes[fj].glow;
						}
					}
					var targetG = activeFg || sg._baseGlowKey || '';
					if (targetG) setImageKey(sg.glowImg, targetG, AT(targetG));
					else setVisible(sg.glowImg, false);
				}
			}
		}
		if (_activeShakeCount > 0) {
			for (var sti = 0; sti < _allSeatsRef.length; sti++) {
				var sObj = _allSeatsRef[sti];
				if (sti > 0 && !sObj._vis) continue;
				var shkKey = (sObj === meSeat) ? 'me' : ('s' + sObj.seatIdx);
				var shk = seatShakeMap[shkKey];
				if (!shk) continue;
				var sel = nowMs - shk.startMs;
				if (sel >= 0 && sel < 220) {
					var decay = 1.0 - sel / 220.0;
					setPos(sObj, sObj._baseX + Math.round(Math.sin(sel * 0.085) * shk.amp * decay), sObj._baseY);
				} else {
					delete seatShakeMap[shkKey];
					if (_activeShakeCount > 0) _activeShakeCount--;
					setPos(sObj, sObj._baseX, sObj._baseY);
				}
			}
		}
		if (_handAnimActive && handAnimMap) {
			var stillMovingH = false;
			for (var hi0 = 0; hi0 < MAX_HAND; hi0++) {
				var ho0 = handPool[hi0];
				if (!ho0._vis || !ho0.cardObj || ho0._tx === undefined) continue;
				var hSt0 = handAnimMap.get(ho0.cardObj);
				if (!hSt0) continue;
				var ddx0 = ho0._tx - hSt0.x, ddy0 = ho0._ty - hSt0.y;
				if (Math.abs(ddx0) >= 0.6 || Math.abs(ddy0) >= 0.6) {
					hSt0.x = Math.abs(ddx0) < 0.6 ? ho0._tx : (hSt0.x + ddx0 * 0.30);
					hSt0.y = Math.abs(ddy0) < 0.6 ? ho0._ty : (hSt0.y + ddy0 * 0.30);
					setPos(ho0, Math.round(hSt0.x), Math.round(hSt0.y));
					if (Math.abs(ho0._tx - hSt0.x) >= 0.6 || Math.abs(ho0._ty - hSt0.y) >= 0.6) stillMovingH = true;
				}
			}
			_handAnimActive = stillMovingH;
		}
		if (_tableAnimActive && tableAnimMap) {
			var stillMovingT = false;
			for (var di0 = 0; di0 < 5; di0++) {
				var dc0 = discardPool[di0];
				if (!dc0._vis || !dc0._cardRef || dc0._tx === undefined) continue;
				var tSt0 = tableAnimMap.get(dc0._cardRef);
				if (!tSt0) continue;
				var tel0 = nowMs - tSt0.startMs;
				if (tel0 >= 0 && tel0 < tSt0.dur) {
					var tt0 = tel0 / tSt0.dur;
					var te0 = 1.0 - (1.0 - tt0) * (1.0 - tt0) * (1.0 - tt0);
					tSt0.curX = tSt0.sx + (dc0._tx - tSt0.sx) * te0;
					tSt0.curY = tSt0.sy + (dc0._ty - tSt0.sy) * te0 - Math.sin(te0 * 3.14159265) * 22.0;
					setPos(dc0, Math.round(tSt0.curX), Math.round(tSt0.curY));
					stillMovingT = true;
				} else {
					var dxR0 = dc0._tx - tSt0.curX, dyR0 = dc0._ty - tSt0.curY;
					if (Math.abs(dxR0) >= 0.6 || Math.abs(dyR0) >= 0.6) {
						tSt0.curX = Math.abs(dxR0) < 0.6 ? dc0._tx : (tSt0.curX + dxR0 * 0.28);
						tSt0.curY = Math.abs(dyR0) < 0.6 ? dc0._ty : (tSt0.curY + dyR0 * 0.28);
						setPos(dc0, Math.round(tSt0.curX), Math.round(tSt0.curY));
						if (Math.abs(dc0._tx - tSt0.curX) >= 0.6 || Math.abs(dc0._ty - tSt0.curY) >= 0.6) stillMovingT = true;
					}
				}
			}
			_tableAnimActive = stillMovingT;
		}
	}

	var _lastTexReadySeq = 0;
	function syncFromNoname(nowMs) {
		_curFrameId++;
		syncTexCacheEpoch();
		var curReadySeq = (typeof __nn.tex_ready_count === 'function') ? __nn.tex_ready_count() : 0;
		var texJustLanded = (curReadySeq !== _lastTexReadySeq);
		if (texJustLanded) {
			_lastTexReadySeq = curReadySeq;
			_hudDirty = true;
			if (menuOpen) refreshMenuLabels();
			if (inspectOpen) refreshInspectPanel();
		}
		if (_needResyncImages) {
			_needResyncImages = false;
			applyBgImage();
			if (mainMenuOpen) refreshMainMenu();
			if (menuOpen) refreshMenuLabels();
			if (inspectOpen) refreshInspectPanel();
			if (cardInspectOpen) refreshCardInspectPanel();
		}
		var nn = g.__noname;
		if (!nn || !nn.game || !nn.ui || !nn._status) { updatePerfHud(nowMs); return; }
		installUpstreamHooks(nn);
		ensureFallbackTranslations(nn, nowMs);
		var game = nn.game, ui = nn.ui, _status = nn._status, lib = nn.lib, get = nn.get;
		// Self-heal invisible upstream HTML `ui.intro`/`.poplayer`/`.dialog.popped` popups that call `game.pause2()` (unreachable on PocketJS Vita UI!)
		if (_status.paused2) {
			if (ui.intro) {
				try { if (typeof ui.intro._close === 'function') ui.intro._close(); else if (typeof ui.intro.close === 'function') ui.intro.close(); } catch (e) {}
				try { delete ui.intro; } catch (e) {}
			}
			if (ui.window && typeof ui.window.querySelectorAll === 'function') {
				try {
					var stalePops = ui.window.querySelectorAll('.poplayer, .dialog.popped');
					for (var spi = 0; spi < stalePops.length; spi++) {
						if (stalePops[spi] && typeof stalePops[spi].remove === 'function') stalePops[spi].remove();
					}
				} catch (e) {}
			}
			if (ui.control && ui.control.classList && ui.control.classList.contains('hidden') && typeof ui.control.show === 'function') {
				try { ui.control.show(); } catch (e) {}
			}
			try { if (typeof game.resume2 === 'function') game.resume2(); else _status.paused2 = false; } catch (e) {}
			_hudDirty = true;
		}

		// Start official BGM on first live frame if enabled
		if (!bgmStarted && activeBgmOn && activeBgmFile !== 'off' && typeof __nn.music_play === 'function') {
			bgmStarted = true;
			__nn.music_play('audio/background/' + activeBgmFile, Math.max(1, Math.min(255, Math.round(220 * activeBgmVol / 100))));
		}

		// P0 60 FPS fast-path: skip full battle-HUD projection while full-screen cover/menu/victory covers the stage!
		if (mainMenuOpen || menuOpen || overOpen) {
			timerBarVisible = false;
			if (skillBannerObj._vis) setVisible(skillBannerObj, false);
			if (turnStartObj._vis) setVisible(turnStartObj, false);
			if (chatBubbleObj._vis) setVisible(chatBubbleObj, false);
			updatePerfHud(nowMs);
			return;
		}

		// Auto-hide expired overlays/callouts (and suppress ALL combat overlays while ANY modal/scroll is open!)
		var hideCombatFx = isAnyModalOpen();
		if (skillBannerObj._vis && (skillBannerObj.until <= nowMs || hideCombatFx)) setVisible(skillBannerObj, false);
		if (turnStartObj._vis && (turnStartObj.until <= nowMs || hideCombatFx || skillBannerObj._vis || _orderingCount > 0 || (activeDlgCount > 0))) setVisible(turnStartObj, false);
		if (chatBubbleObj._vis && (chatBubbleObj.until <= nowMs || hideCombatFx)) setVisible(chatBubbleObj, false);
		for (var cli = 0; cli < CALLOUT_CAP; cli++) {
			if (calloutPool[cli]._vis && (calloutPool[cli].until <= nowMs || hideCombatFx)) setVisible(calloutPool[cli], false);
		}

		// Smart Event-Driven + 15Hz Throttled Battle HUD Projection:
		// Zero-latency on ANY input/event/phase/selection/pile/hand change, ~75% fewer full syncs when idle waiting!
		var evSig = _status.event || null;
		var stepSig = evSig ? (evSig.step | 0) : -1;
		var phaseSig = _status.currentPhase || null;
		var pausedSig = !!_status.paused;
		var dlgSig = ui.dialog || null;
		var pileSig = (ui.cardPile && ui.cardPile.childNodes) ? ui.cardPile.childNodes.length : 0;
		var handSig = (game.me && game.me.node && game.me.node.handcards1 && game.me.node.handcards1.childNodes) ? game.me.node.handcards1.childNodes.length : -1;
		var ctrlSig = ui.controls ? ui.controls.length : 0;
		var confSig = (ui.confirm && ui.confirm.childNodes) ? ui.confirm.childNodes.length : 0;
		var arenaSig = (ui.ordering && ui.ordering.childNodes) ? ui.ordering.childNodes.length : 0;
		var selCSig = (ui.selected && ui.selected.cards) ? ui.selected.cards.length : 0;
		var selTSig = (ui.selected && ui.selected.targets) ? ui.selected.targets.length : 0;
		var selBSig = (ui.selected && ui.selected.buttons) ? ui.selected.buttons.length : 0;
		var sigChanged = (evSig !== _sigEv || stepSig !== _sigStep || phaseSig !== _sigPhase ||
			pausedSig !== _sigPaused || dlgSig !== _sigDlg || pileSig !== _sigPile ||
			handSig !== _sigHand || ctrlSig !== _sigCtrl || confSig !== _sigConf ||
			arenaSig !== _sigArena || selCSig !== _sigSelC || selTSig !== _sigSelT || selBSig !== _sigSelB);
		var hadInputWarm = _inputWarmFrames > 0;
		if (hadInputWarm) { _inputWarmFrames--; sigChanged = true; }
		var needImmediate = hadInputWarm || (dlgSig !== _sigDlg) || (phaseSig !== _sigPhase) || texJustLanded;
		var dtSync = nowMs - _lastFullSyncMs;
		/* Zero-latency on local input/dialog/phase/async-tex-ready; coalesce rapid background AI cascades to 30 Hz (33ms) while keeping 60 Hz animations! */
		if ((!_hudDirty && !sigChanged && dtSync < 200) || (!needImmediate && dtSync < 33)) {
			tickFastAnims(nowMs);
			updatePerfHud(nowMs);
			return;
		}
		_hudDirty = false;
		_lastFullSyncMs = nowMs;
		_sigEv = evSig; _sigStep = stepSig; _sigPhase = phaseSig; _sigPaused = pausedSig;
		_sigDlg = dlgSig; _sigPile = pileSig; _sigHand = handSig; _sigCtrl = ctrlSig;
		_sigConf = confSig; _sigArena = arenaSig; _sigSelC = selCSig; _sigSelT = selTSig; _sigSelB = selBSig;

		// Top HUD: Match timer + Round + Live Cardback Deck count + Mission Roles
		var elapsedSec = Math.max(0, Math.floor((nowMs - matchStartMs) / 1000));
		var mm = Math.floor(elapsedSec / 60), ss = elapsedSec % 60;
		var timeStr = (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
		setText(clockRoundT, timeStr + '  第' + (game.roundNumber || 0) + '轮');
		var topCb = getCardbackTex();
		setImageKey(topDeckBgImg, topCb.key, topCb.tex);
		var pileLen = (ui.cardPile && ui.cardPile.childNodes) ? ui.cardPile.childNodes.length : 0;
		setText(topDeckNumT, String(pileLen));

		// Dynamic mission counts
		var allAlive = game.players || [];
		var cZhu = 0, cZhong = 0, cFan = 0, cNei = 0;
		for (var mi = 0; mi < allAlive.length; mi++) {
			var id0 = allAlive[mi] && allAlive[mi].identity;
			if (id0 === 'zhu') cZhu++; else if (id0 === 'zhong' || id0 === 'mingzhong') cZhong++;
			else if (id0 === 'fan') cFan++; else if (id0 === 'nei') cNei++;
		}
		var cmode0 = (lib.config && lib.config.mode) || 'identity';
		if (cmode0 === 'identity' && !(_status && _status.mode === 'purple') && (cZhu + cZhong + cFan + cNei > 0)) {
			setVisible(missionRolesT, false);
			setVisible(missionZhuT, true);
			setVisible(missionZhongT, true);
			setVisible(missionFanT, true);
			setVisible(missionNeiT, true);
			setText(missionZhuT,   '主×' + cZhu,   0xffff6452);
			setText(missionZhongT, '忠×' + cZhong, 0xffffc846);
			setText(missionFanT,   '反×' + cFan,   0xff5ce07e);
			setText(missionNeiT,   '内×' + cNei,   0xff68bcff);
			var myId = game.me && game.me.identity;
			if (myId === 'zhu' || myId === 'zhong' || myId === 'mingzhong') {
				setText(missionGoal1T, '保护己方主公'); setText(missionGoal2T, '击败反贼内奸');
			} else if (myId === 'fan') {
				setText(missionGoal1T, '击杀敌方主公'); setText(missionGoal2T, '与反贼协同作战');
			} else if (myId === 'nei') {
				setText(missionGoal1T, '先清反贼忠臣'); setText(missionGoal2T, '最后单挑主公');
			} else {
				setText(missionGoal1T, '点击此处或牌堆'); setText(missionGoal2T, '查看实时记牌器');
			}
		} else {
			var mTag = '模式：' + cmode0;
			var g1 = '点击此处或牌堆', g2 = '查看实时记牌器';
			if (cmode0 === 'versus') {
				var vsub = (_status && _status.mode) || readCfg().versus_mode_mode_config_versus || 'two';
				mTag = '对决·' + VERSUS_MODES[findById(VERSUS_MODES, vsub)].short;
				if (vsub === 'four' || vsub === 'guandu') { g1 = '保护己方主公'; g2 = '击杀敌方主公'; }
				else { g1 = '与队友协同作战'; g2 = '击败全部敌方角色'; }
			} else if (cmode0 === 'single') {
				var ssub = readCfg().single_mode_mode_config_single || 'normal';
				var smObj = SINGLE_MODES[findById(SINGLE_MODES, ssub)];
				mTag = '单挑·' + (smObj.short || smObj.label);
				g1 = '1v1 正面决斗'; g2 = '击败对手所有武将';
			} else if (cmode0 === 'doudizhu') {
				mTag = '斗地主 · 1v2';
				g1 = (game.me && game.me.identity === 'zhu') ? '击杀全部农民' : '联手击败地主';
				g2 = '点击查看实时记牌器';
			} else if (cmode0 === 'guozhan') {
				mTag = '国战 · ' + allAlive.length + '人';
				g1 = '暗置双将珠联璧合'; g2 = '消灭所有其他势力';
			} else if (cmode0 === 'boss') {
				mTag = '挑战 · 1v3';
				g1 = '联手讨伐强敌Boss'; g2 = '点击查看实时记牌器';
			} else if (cmode0 === 'identity' && (_status && _status.mode === 'purple')) {
				mTag = '身份 · 3v3v2';
				g1 = '三方阵营混战'; g2 = '达成己方阵营胜利';
			} else {
				var moIdx = findById(ALL_MODES, cmode0);
				if (ALL_MODES[moIdx] && ALL_MODES[moIdx].id === cmode0) mTag = ALL_MODES[moIdx].full;
			}
			setVisible(missionZhuT, false);
			setVisible(missionZhongT, false);
			setVisible(missionFanT, false);
			setVisible(missionNeiT, false);
			setVisible(missionRolesT, true);
			setText(missionRolesT, mTag.slice(0, 14));
			setText(missionGoal1T, g1); setText(missionGoal2T, g2);
		}

		// Pre-check if a dialog covers the board (cached DOM queries — zero per-frame selector scans on static dialogs!)
		var curMode = (lib && lib.config && lib.config.mode) || 'identity';
		var evPre = _status && _status.event;
		var preDlg = resolveActiveDialog(ui, evPre);
		var isDoubleDraft = !!(evPre && evPre.name === 'chooseCharacter' && Array.isArray(evPre.avatars) && evPre.avatars.length > 0 && typeof evPre.clickAvatar === 'function');
		var isConnectRooms = !!(curMode === 'connect' && game.online && Array.isArray(ui.rooms) && ui.rooms.length > 0 && !(game.players && game.players.length > 0));
		var domBtnNodes = null, stoneDeckNodes = null, brawlPackNodes = null, brawlStartBtn = null, dlgCtrlNodes = null;
		if (preDlg) {
			var pLen0 = preDlg.childNodes ? preDlg.childNodes.length : 0;
			var cLen0 = (preDlg.content && preDlg.content.childNodes) ? preDlg.content.childNodes.length : 0;
			var bLen0 = (preDlg.buttons && preDlg.buttons.length) ? preDlg.buttons.length : 0;
			if (_dlgQRef !== preDlg || _dlgQParentLen !== pLen0 || _dlgQContentLen !== cLen0 || _dlgQBtnLen !== bLen0 || _dlgQMode !== curMode) {
				_dlgQRef = preDlg; _dlgQParentLen = pLen0; _dlgQContentLen = cLen0; _dlgQBtnLen = bLen0; _dlgQMode = curMode;
				_dlgQDomBtns = (bLen0 === 0 && preDlg.content && typeof preDlg.content.querySelectorAll === 'function')
					? preDlg.content.querySelectorAll('.button') : null;
				_dlgQStoneDecks = (curMode === 'stone' && bLen0 === 0 && (!_dlgQDomBtns || _dlgQDomBtns.length === 0) &&
					preDlg.content && typeof preDlg.content.querySelectorAll === 'function')
					? preDlg.content.querySelectorAll('.deckitem') : null;
				_dlgQBrawlPacks = (curMode === 'brawl' && bLen0 === 0 && typeof preDlg.querySelectorAll === 'function')
					? preDlg.querySelectorAll('.packnode > .dialogbutton') : null;
				_dlgQBrawlStart = (curMode === 'brawl' && preDlg.content && typeof preDlg.content.querySelector === 'function')
					? preDlg.content.querySelector('.menubutton.round.highlight') : null;
				_dlgQCtrlNodes = (bLen0 === 0 && (!_dlgQDomBtns || _dlgQDomBtns.length === 0) &&
					(!_dlgQStoneDecks || _dlgQStoneDecks.length === 0) && (!_dlgQBrawlPacks || _dlgQBrawlPacks.length === 0) &&
					preDlg.content && typeof preDlg.content.querySelectorAll === 'function')
					? preDlg.content.querySelectorAll('.pointerdiv') : null;
			}
			domBtnNodes = _dlgQDomBtns;
			stoneDeckNodes = _dlgQStoneDecks;
			brawlPackNodes = _dlgQBrawlPacks;
			brawlStartBtn = _dlgQBrawlStart;
			dlgCtrlNodes = _dlgQCtrlNodes;
		} else if (_dlgQRef !== null) {
			_dlgQRef = null;
			_dlgQDomBtns = _dlgQStoneDecks = _dlgQBrawlPacks = _dlgQBrawlStart = _dlgQCtrlNodes = null;
		}
		var preDlgHasBtns = !!(isDoubleDraft || isConnectRooms ||
			(preDlg && ((preDlg.buttons && preDlg.buttons.length > 0) ||
			(domBtnNodes && domBtnNodes.length > 0) ||
			(stoneDeckNodes && stoneDeckNodes.length > 0) ||
			(brawlPackNodes && brawlPackNodes.length > 0) ||
			(dlgCtrlNodes && dlgCtrlNodes.length > 0))));

		// Sync special mode boards: Chess / Tafang Grid (stays visible during Tafang placement dialogs), Stone Battlefield, Connect Lobby, Brawl Split-Pane Lobby
		var modalCoversBoard = isAnyModalOpen();
		_brawlList = [];
		if (brawlPackNodes && brawlPackNodes.length > 0) {
			for (var bpi = 0; bpi < brawlPackNodes.length; bpi++) {
				var bpn = brawlPackNodes[bpi];
				if (!bpn || bpn._nostart) continue;
				if (bpn.style && bpn.style.display === 'none') continue;
				if (bpn.classList && bpn.classList.contains('nodisplay')) continue;
				_brawlList.push(bpn);
			}
		}
		brawlStartDomNode = brawlStartBtn || null;
		brawlLobbyActive = !mainMenuOpen && !menuOpen && (curMode === 'brawl') && (_brawlList.length > 0);
		chessBoardActive = !modalCoversBoard && (curMode === 'chess' || curMode === 'tafang') && (ui.chesswidth > 0 && ui.chessheight > 0);
		stoneBoardActive = !modalCoversBoard && !preDlgHasBtns && (curMode === 'stone') && (game.players && game.players.length >= 2);
		connectLobbyActive = !mainMenuOpen && !menuOpen && (curMode === 'connect') && !game.online && !!(ui.ipnode || ui.iptext);
		setVisible(chessBoardObj, chessBoardActive);
		setVisible(stoneBoardObj, stoneBoardActive);
		setVisible(connectBoxObj, connectLobbyActive);
		setVisible(brawlBackdropObj, brawlLobbyActive);

		if (brawlLobbyActive) {
			var bTotal = _brawlList.length;
			var bPages = Math.max(1, Math.ceil(bTotal / BRAWL_PAGE_SIZE));
			if (brawlPage >= bPages) brawlPage = bPages - 1;
			if (brawlPage < 0) brawlPage = 0;
			var bActiveIdx = 0;
			for (var bai = 0; bai < bTotal; bai++) {
				if (_brawlList[bai].classList && _brawlList[bai].classList.contains('active')) { bActiveIdx = bai; break; }
			}
			var bStart = brawlPage * BRAWL_PAGE_SIZE;
			setText(brawlHeaderStatT, '共 ' + bTotal + ' 个官方乱斗场景  ·  第 ' + (brawlPage + 1) + ' / ' + bPages + ' 页');
			setText(brawlPageT, (brawlPage + 1) + ' / ' + bPages);
			setText(brawlPrevT, '< 上页', brawlPage > 0 ? 0xfffff0cc : 0xff786f5e);
			setText(brawlNextT, '下页 >', brawlPage + 1 < bPages ? 0xfffff0cc : 0xff786f5e);
			for (var brk = 0; brk < BRAWL_PAGE_SIZE; brk++) {
				var brObj = brawlRows[brk];
				var bIdx = bStart + brk;
				if (bIdx < bTotal) {
					var bNode = _brawlList[bIdx];
					var bKey = bNode.link || '';
					var bInfo = (lib.brawl && bKey && lib.brawl[bKey]) || null;
					var bMode = (bInfo && bInfo.mode) || 'identity';
					var isVersusB = (bMode === 'versus');
					var isActB = (bIdx === bActiveIdx);
					var bTitle = (bInfo && bInfo.name) ? stripHtml(bInfo.name) : stripHtml(bNode.innerHTML || bNode.textContent || bKey);
					setVisible(brObj, true);
					brObj.domNode = bNode;
					brObj.sceneKey = bKey;
					setBoxColors(brObj, isActB ? 0xf548341c : 0xee241d17, isActB ? 0xfff0c868 : 0x66b49658, isActB ? 2 : 1);
					setBoxColors(brObj.pill, isVersusB ? 0xdd1e4c7e : 0xdd7c261d, isVersusB ? 0xdd64b4ff : 0xdddf7860, 1);
					setText(brObj.pill.t, isVersusB ? '对决' : '身份', isVersusB ? 0xffd0ecff : 0xffffdcd0);
					setText(brObj.nameT, bTitle.slice(0, 10), isActB ? 0xfffff6d8 : 0xffdfd2bc);
				} else {
					setVisible(brObj, false);
					brObj.domNode = null;
					brObj.sceneKey = '';
				}
			}
			// Sync Right Preview Card for the active scenario
			var actNode = _brawlList[bActiveIdx];
			var actKey = (actNode && actNode.link) || '';
			var actInfo = (lib.brawl && actKey && lib.brawl[actKey]) || null;
			var actMeta = BRAWL_META[actKey] || { hero: 'caocao', tag: '趣味乱斗', sub: '官方经典乱斗  ·  独立规则剧本' };
			var actIsVs = !!(actInfo && actInfo.mode === 'versus');
			var actTitle = (actInfo && actInfo.name) ? stripHtml(actInfo.name) : stripHtml((actNode && actNode.textContent) || '乱斗场景');
			var hTex = loadCharPortraitWide(actMeta.hero, 0.03, 0.54);
			setImageKey(brawlHeroImg, 'bh:' + actMeta.hero, hTex);
			setBoxColors(brawlModePillObj, actIsVs ? 0xdd1e4c7e : 0xdd7c261d, actIsVs ? 0xdd64b4ff : 0xdddf7860, 1);
			setText(brawlModePillT, actIsVs ? '阵营对决' : '身份乱斗', actIsVs ? 0xffd0ecff : 0xffffe0d4);
			setText(brawlTagPillT, actMeta.tag);
			setText(brawlTitleT, actTitle.slice(0, 10));
			setText(brawlSubT, actMeta.sub);
			// Format `lib.brawl[actKey].intro` cleanly into up to 4 bullets
			var rawIntro = actInfo && actInfo.intro;
			var bulletItems = [];
			if (Array.isArray(rawIntro)) {
				for (var ii = 0; ii < rawIntro.length && bulletItems.length < 4; ii++) {
					var sLine = stripHtml(rawIntro[ii]);
					if (sLine) bulletItems.push(sLine);
				}
			} else if (typeof rawIntro === 'string' && rawIntro) {
				var partsI = stripHtml(rawIntro).split(/[；;]/);
				for (var pi2 = 0; pi2 < partsI.length && bulletItems.length < 4; pi2++) {
					var pTrim = partsI[pi2].trim();
					if (pTrim) bulletItems.push(pTrim);
				}
			}
			if (bulletItems.length === 0) bulletItems.push('选择此场景后点击「开始乱斗」进入特色对局。');
			var curBY = 42;
			for (var bbj = 0; bbj < 4; bbj++) {
				var bbo = brawlBullets[bbj];
				if (bbj < bulletItems.length && curBY < 164) {
					var maxL = bulletItems.length <= 2 ? 3 : 2;
					var wB = wrapCjkLines(bulletItems[bbj], 27, maxL);
					var blkH = Math.max(24, wB.length * 18 + 8);
					setVisible(bbo.dot, true);
					setPos(bbo.dot, 18, curBY + 5);
					setVisible(bbo.t, true);
					setRect(bbo.t, 34, curBY, 424, blkH);
					setText(bbo.t, wB.join('\n'));
					curBY += blkH + 4;
				} else {
					setVisible(bbo.dot, false);
					setVisible(bbo.t, false);
					setText(bbo.t, '');
				}
			}
		}

		if (chessBoardActive) {
			var isTafangBoard = (curMode === 'tafang');
			var gCols = Math.max(1, Math.min(12, ui.chesswidth | 0));
			var gRows = Math.max(1, Math.min(11, ui.chessheight | 0));
			var maxCells = Math.min(CHESS_CELL_CAP, gCols * gRows);
			setVisible(chessTopBarObj, !isTafangBoard);
			setVisible(chessRightChessObj, !isTafangBoard);
			setVisible(chessRightTafangObj, isTafangBoard);
			var gridFrameX = isTafangBoard ? 180 : 176;
			var gridFrameY = isTafangBoard ? 8 : 34;
			var gridFrameW = isTafangBoard ? 608 : 616;
			var gridFrameH = isTafangBoard ? 306 : 280;
			var cellGap = isTafangBoard ? 2 : 4;
			var availW = gridFrameW - 12;
			var availH = gridFrameH - 12;
			var cellW = Math.floor((availW - cellGap * (gCols - 1)) / gCols);
			var cellH = Math.floor((availH - cellGap * (gRows - 1)) / gRows);
			var totalGW = cellW * gCols + cellGap * (gCols - 1);
			var totalGH = cellH * gRows + cellGap * (gRows - 1);
			var ox = gridFrameX + Math.floor((gridFrameW - totalGW) * 0.5);
			var oy = gridFrameY + Math.floor((gridFrameH - totalGH) * 0.5);
			var gridGeomChanged = (gCols !== lastChessCols || gRows !== lastChessRows || curMode !== lastChessMode);
			lastChessCols = gCols; lastChessRows = gRows; lastChessMode = curMode;
			if (gridGeomChanged) {
				setRect(chessGridBgObj, gridFrameX, gridFrameY, gridFrameW, gridFrameH);
			}
			var moveMap = Object.create(null);
			if (Array.isArray(ui.movegrids)) {
				for (var mg = 0; mg < ui.movegrids.length; mg++) {
					var mgn = ui.movegrids[mg];
					if (mgn && mgn.dataset && mgn.dataset.position !== undefined) moveMap[String(mgn.dataset.position)] = mgn;
				}
			}
			// Tafang recruitment placement grids (`event.playergrids` / `.playerblank.glow` inside `ui.chess`)!
			var placeMap = Object.create(null);
			var evCur = _status.event;
			if (evCur && Array.isArray(evCur.playergrids)) {
				for (var pg2 = 0; pg2 < evCur.playergrids.length; pg2++) {
					var pgn = evCur.playergrids[pg2];
					if (pgn && pgn.dataset && pgn.dataset.position !== undefined && pgn.parentNode &&
						!(pgn.classList && pgn.classList.contains('removing'))) {
						placeMap[String(pgn.dataset.position)] = pgn;
					}
				}
			}
			var obsMap = Object.create(null);
			if (Array.isArray(game.obstacles)) {
				for (var ob = 0; ob < game.obstacles.length; ob++) {
					var obn = game.obstacles[ob];
					if (obn && obn.dataset && obn.dataset.position !== undefined) obsMap[String(obn.dataset.position)] = obn;
				}
			}
			var tafangEndMap = Object.create(null);
			var tafangEndList = [];
			if (isTafangBoard) {
				if (Array.isArray(_status.tafangend) && _status.tafangend.length > 0) {
					for (var tei = 0; tei < _status.tafangend.length; tei++) {
						var tek = String(_status.tafangend[tei]);
						tafangEndMap[tek] = 1;
						tafangEndList.push(tek);
					}
				} else {
					for (var te2 = 0; te2 < gCols; te2++) {
						var tePos = String((gRows - 1) * gCols + te2);
						if (!obsMap[tePos]) { tafangEndMap[tePos] = 1; tafangEndList.push(tePos); }
					}
				}
			}
			var tafangEndCenterKey = tafangEndList.length > 0 ? tafangEndList[Math.floor(tafangEndList.length * 0.5)] : '';
			var posPlayerMap = Object.create(null);
			var pSources = (game.players || []).concat(game.treasures || []);
			for (var ps2 = 0; ps2 < pSources.length; ps2++) {
				var pp = pSources[ps2];
				if (pp && pp.dataset && pp.dataset.position !== undefined) posPlayerMap[String(pp.dataset.position)] = pp;
			}
			// Show active non-button placement caption (e.g. `选择一个位置安排【曹操】` / `选择一个位置放置【木桶】`)
			var boardPrompt = '';
			if (!preDlgHasBtns && preDlg && preDlg.content && preDlg.content.firstChild) {
				boardPrompt = stripHtml(preDlg.content.firstChild.textContent || '');
			}
			// Clamp hardware D-Pad grid cursor & auto-snap onto active move/placement grids when present
			if (chessCursorIdx < 0 || chessCursorIdx >= maxCells) chessCursorIdx = 0;
			var hasActiveGridMoves = (Array.isArray(ui.movegrids) && ui.movegrids.length > 0) ||
				(evCur && Array.isArray(evCur.playergrids) && evCur.playergrids.length > 0);
			if (hasActiveGridMoves && !preDlgHasBtns) {
				var curGridKey = String(chessCursorIdx);
				if (!moveMap[curGridKey] && !placeMap[curGridKey]) {
					for (var skc = 0; skc < maxCells; skc++) {
						var ksc = String(skc);
						if (placeMap[ksc] || moveMap[ksc]) { chessCursorIdx = skc; break; }
					}
				}
			}
			var allyCnt = 0, enemyCnt = 0;
			var focusUnit = null, firstAliveP = null;
			if (battleZone === 1 && posPlayerMap[String(chessCursorIdx)]) {
				focusUnit = posPlayerMap[String(chessCursorIdx)];
			}
			for (var ap = 0; ap < (game.players || []).length; ap++) {
				var gp = game.players[ap];
				if (!gp || (gp.isDead && gp.isDead())) continue;
				if (!firstAliveP) firstAliveP = gp;
				if (!focusUnit && gp.classList && gp.classList.contains('selected')) focusUnit = gp;
				if ((game.me && game.me.name && gp.side === game.me.side) || (Array.isArray(_status.friends) && _status.friends.indexOf(gp) >= 0)) allyCnt++;
				else enemyCnt++;
			}
			if (!focusUnit) focusUnit = (_status.currentPhase && !(_status.currentPhase.isDead && _status.currentPhase.isDead())) ? _status.currentPhase : (game.me || firstAliveP);
			var curRoundC = _status.turnCount || game.roundNumber || 1;
			if (!isTafangBoard) {
				setText(chessHeadT, boardPrompt ? boardPrompt.slice(0, 28) : ('战棋沙盘 · ' + gCols + '×' + gRows + ' 战术网格'));
				setText(chessStatT, '友军 ' + allyCnt + '  ·  敌军 ' + enemyCnt + '  ·  第' + curRoundC + '轮');
				if (focusUnit) {
					var fIsAlly = (game.me && game.me.name && focusUnit.side === game.me.side) || (Array.isArray(_status.friends) && _status.friends.indexOf(focusUnit) >= 0);
					setBoxColors(chessFocusFrameObj, undefined, fIsAlly ? 0xff4cd680 : 0xffe85448, 1);
					var fTex = focusUnit.name ? loadCharPortraitWide(focusUnit.name, 0.04, 0.78) : -1;
					setImageKey(chessFocusPort, 'cf:' + (focusUnit.name || ''), fTex);
					setText(chessFocusNameT, translateChar(focusUnit.name || '', get, lib).slice(0, 5));
					var grpMapC = { wei: '魏', shu: '蜀', wu: '吴', qun: '群', shen: '神', jin: '晋', ye: '野' };
					var fGrpStr = grpMapC[focusUnit.group] || '群';
					setText(chessFocusCampT, (fIsAlly ? '友军' : '敌军') + ' · ' + fGrpStr, fIsAlly ? 0xff78e49c : 0xffff8e7c);
					setText(chessFocusHpT, '体力 ' + (focusUnit.hp | 0) + ' / ' + (focusUnit.maxHp || focusUnit.hp || 0));
					var fPosNum = (focusUnit.dataset && focusUnit.dataset.position !== undefined) ? (parseInt(focusUnit.dataset.position, 10) | 0) : -1;
					var fCoord = fPosNum >= 0 ? ('坐标 (' + ((fPosNum % gCols) + 1) + ', ' + (((fPosNum / gCols) | 0) + 1) + ')') : '战棋沙盘';
					var fMoveTag = (Array.isArray(ui.movegrids) && ui.movegrids.length > 0) ? ' · 可移动' : ((focusUnit === _status.currentPhase) ? ' · 行动中' : '');
					setText(chessFocusMetaT, fCoord + fMoveTag);
				} else {
					setVisible(chessFocusPort, false);
					setText(chessFocusNameT, '等待开战');
					setText(chessFocusCampT, '战棋模式', 0xffb8aa90);
					setText(chessFocusHpT, '');
					setText(chessFocusMetaT, gCols + '×' + gRows + ' 战术沙盘');
				}
			} else {
				var totalWavesT = _status.turnTotal || 10;
				setText(tafangRightTitleT, '塔防战况 · ' + gCols + '×' + gRows);
				setText(tafangWaveT, '第 ' + curRoundC + ' / ' + totalWavesT + ' 轮');
				setText(tafangAllyT, allyCnt + ' 名在场');
				setText(tafangEnemyT, enemyCnt + ' 名逼近');
				setText(tafangGoalT, boardPrompt ? '点击蓝格部署' : '阻止越过底线');
			}

			var cwIn = Math.max(12, cellW - 4), chIn = Math.max(12, cellH - 4);
			for (var ci4 = 0; ci4 < CHESS_CELL_CAP; ci4++) {
				var cObj = chessCells[ci4];
				if (ci4 < maxCells) {
					var gc2 = ci4 % gCols, gr2 = (ci4 / gCols) | 0;
					var key = String(ci4);
					var pOcc = posPlayerMap[key] || null;
					var mOcc = moveMap[key] || null;
					var plOcc = placeMap[key] || null;
					var oOcc = obsMap[key] || null;
					setVisible(cObj, true);
					if (gridGeomChanged) {
						setRect(cObj, ox + gc2 * (cellW + cellGap), oy + gr2 * (cellH + cellGap), cellW, cellH);
						B.setF32(cObj.id, P.RADIUS, isTafangBoard ? 0 : 4); /* Sharp inlaid Tafang tiles: 99 cells -> 1 batched GXM tri draw! */
						setRect(cObj.portImg, isTafangBoard ? 1 : 2, isTafangBoard ? 1 : 2, isTafangBoard ? (cellW - 2) : cwIn, isTafangBoard ? (cellH - 2) : chIn);
						setPos(cObj.dotObj, Math.floor((cellW - 10) * 0.5), Math.floor((cellH - 10) * 0.5));
						if (isTafangBoard) {
							setRect(cObj.nameBg, 2, 4, Math.max(24, cellW - 22), 16);
							setRect(cObj.nameBg.t, 3, 1, Math.max(18, cellW - 26), 14);
							setRect(cObj.hpObj, cellW - 18, 4, 16, 16);
							setRect(cObj.hpObj.t, 0, 1, 16, 14);
							setRect(cObj.lblT, 2, 4, cellW - 4, 16);
						} else {
							setRect(cObj.nameBg, 2, Math.max(4, cellH - 16), cellW - 4, 14);
							setRect(cObj.nameBg.t, 4, 0, Math.max(20, cellW - 10), 14);
							setRect(cObj.hpObj, cellW - 19, 2, 17, 17);
							setRect(cObj.hpObj.t, 0, 1, 17, 15);
							setRect(cObj.lblT, 2, Math.max(2, Math.floor((cellH - 16) * 0.5)), cellW - 4, 16);
						}
					}
					cObj.posIdx = ci4; cObj.player = pOcc; cObj.moveNode = mOcc; cObj.placeNode = plOcc; cObj.obsNode = oOcc;
					var isCellCur = (battleZone === 1 && ci4 === chessCursorIdx);
					if (pOcc) {
						var isTreasure = Array.isArray(game.treasures) && game.treasures.indexOf(pOcc) >= 0;
						var isAlly = isTreasure || (game.me && game.me.name && pOcc.side === game.me.side) || (Array.isArray(_status.friends) && _status.friends.indexOf(pOcc) >= 0);
						var isSelP = !!(pOcc.classList && pOcc.classList.contains('selected'));
						var isCanP = !!(pOcc.classList && pOcc.classList.contains('selectable'));
						var isMeP  = !!(game.me && pOcc === game.me);
						var bcP = isCellCur ? 0xffffec60 : (isSelP ? 0xffffd858 : (isCanP ? 0xff62d4ff : (isTreasure ? 0xffe4b84c : (isMeP && !isTafangBoard ? 0xfff5d460 : (isAlly ? 0xff4cd680 : 0xffe85448)))));
						setBoxColors(cObj, isTreasure ? 0xcc302412 : (isAlly ? 0xcc162c1e : 0xcc321616), bcP, isCellCur ? 3 : 2);
						var pTexC = (!isTreasure && pOcc.name) ? loadCharPortraitWide(pOcc.name, isTafangBoard ? 0.08 : 0.04, isTafangBoard ? 0.36 : 0.56) : -1;
						setImageKey(cObj.portImg, (isTafangBoard ? 'cpt:' : 'cpc:') + (pOcc.name || ''), pTexC);
						setVisible(cObj.dotObj, false);
						setVisible(cObj.nameBg, true);
						setText(cObj.nameBg.t, translateChar(pOcc.name || '', get, lib).slice(0, isTafangBoard ? 3 : 4), isTreasure ? 0xffffe8a0 : 0xfffff4e0);
						setText(cObj.lblT, '');
						var showHpBadge = (!isTreasure && typeof pOcc.hp === 'number');
						setVisible(cObj.hpObj, showHpBadge);
						if (showHpBadge) {
							var hpBgC = (pOcc.hp <= 1) ? 0xffc8241e : (isAlly ? 0xee1e7442 : 0xee9e2420);
							setBoxColors(cObj.hpObj, hpBgC, 0xffe8dcc4, 1);
							setText(cObj.hpObj.t, String(pOcc.hp), 0xffffffff);
						}
					} else if (mOcc) {
						setVisible(cObj.portImg, false); setVisible(cObj.hpObj, false); setVisible(cObj.nameBg, false);
						setBoxColors(cObj, isCellCur ? 0xbe348cc0 : 0x8c246c98, isCellCur ? 0xffffec60 : 0xff62d4ff, isCellCur ? 3 : 2);
						setVisible(cObj.dotObj, !isTafangBoard);
						setText(cObj.lblT, isTafangBoard ? '移动' : '', 0xffe4f8ff);
					} else if (plOcc) {
						setVisible(cObj.portImg, false); setVisible(cObj.hpObj, false); setVisible(cObj.nameBg, false); setVisible(cObj.dotObj, false);
						setBoxColors(cObj, isCellCur ? 0xbe2c8ab8 : (isTafangBoard ? 0x961f6894 : 0x8c1c6c4e), isCellCur ? 0xffffec60 : (isTafangBoard ? 0xff62d4ff : 0xff64f0b0), isCellCur ? 3 : 2);
						setText(cObj.lblT, isTafangBoard ? '+ 可部署' : '+ 布阵', isTafangBoard ? 0xffe4f8ff : 0xffd8ffe8);
					} else if (oOcc) {
						var canBuild = !!(oOcc.classList && (oOcc.classList.contains('selectable') || oOcc.classList.contains('glow')));
						setVisible(cObj.portImg, false); setVisible(cObj.hpObj, false); setVisible(cObj.nameBg, false); setVisible(cObj.dotObj, false);
						if (isTafangBoard) {
							setBoxColors(cObj, canBuild ? 0xc6644818 : 0xc2191512, isCellCur ? 0xffffec60 : (canBuild ? 0xffffd858 : 0x00000000), isCellCur ? 2 : (canBuild ? 2 : 0));
							setText(cObj.lblT, canBuild ? '可建' : '', 0xfffff0a0);
						} else {
							setBoxColors(cObj, canBuild ? 0xc6644818 : 0xc21e1a16, isCellCur ? 0xffffec60 : (canBuild ? 0xffffd858 : 0x6c7c6e58), isCellCur ? 3 : (canBuild ? 2 : 1));
							setText(cObj.lblT, canBuild ? '可建' : '石障', canBuild ? 0xfffff0a0 : 0xff928876);
						}
					} else {
						setVisible(cObj.portImg, false); setVisible(cObj.hpObj, false); setVisible(cObj.nameBg, false); setVisible(cObj.dotObj, false);
						if (isTafangBoard) {
							if (tafangEndMap[key]) {
								setBoxColors(cObj, isCellCur ? 0xdc6e261e : 0x907e2a22, isCellCur ? 0xffffec60 : 0x00000000, isCellCur ? 2 : 0);
								setText(cObj.lblT, key === tafangEndCenterKey ? '守卫底线' : '', 0xffffd8c4);
							} else {
								setBoxColors(cObj, isCellCur ? 0xdc4c3d26 : 0x765a472e, isCellCur ? 0xffffec60 : 0x00000000, isCellCur ? 2 : 0);
								var showDirArrow = (gr2 === 2 || gr2 === 5) && !obsMap[key];
								setText(cObj.lblT, showDirArrow ? '↓' : '', 0xccfff0c8);
							}
						} else {
							var darkCell = ((gc2 + gr2) % 2) === 0;
							setBoxColors(cObj, isCellCur ? 0xdc342b1c : (darkCell ? 0x54261f16 : 0x461c1711), isCellCur ? 0xffffec60 : 0x429c8256, isCellCur ? 2 : 1);
							setText(cObj.lblT, '');
						}
					}
				} else {
					setVisible(cObj, false);
					cObj.player = null; cObj.moveNode = null; cObj.placeNode = null; cObj.obsNode = null;
				}
			}
		}

		if (stoneBoardActive) {
			var sFriends = [], sEnemies = [];
			for (var sp3 = 0; sp3 < (game.players || []).length; sp3++) {
				var stp = game.players[sp3];
				if (!stp || (stp.isDead && stp.isDead())) continue;
				var isAllyS = (stp === game.me) || (stp.side !== undefined && game.me && stp.side === game.me.side) ||
				              (Array.isArray(game.friends) && game.friends.indexOf(stp) >= 0);
				if (isAllyS) sFriends.push(stp);
				else sEnemies.push(stp);
			}
			var eLead = sEnemies[0] || game.enemy || null;
			var fLead = game.me || sFriends[0] || null;
			var eAct = (eLead && typeof eLead.actcount === 'number') ? eLead.actcount : 0;
			var eRem = (eLead && typeof eLead.getActCount === 'function') ? Math.max(0, eAct - (eLead.getActCount() | 0)) : eAct;
			var fAct = (fLead && typeof fLead.actcount === 'number') ? fLead.actcount : 0;
			var fRem = (fLead && typeof fLead.getActCount === 'function') ? Math.max(0, fAct - (fLead.getActCount() | 0)) : fAct;
			var eRage = Math.max(0, Math.min(100, Math.round(_status.enemyRage || 0)));
			var fRage = Math.max(0, Math.min(100, Math.round(_status.friendRage || 0)));
			stoneManaRem = Math.max(0, Math.min(10, fRem | 0));
			stoneManaMax = Math.max(0, Math.min(10, fAct | 0));
			setText(stoneEnemyHeadT, '敌方阵营 · ' + (eLead ? translateChar(eLead.name, get, lib) : '敌方') + ' (' + sEnemies.length + '/' + STONE_SIDE_CAP + ')');
			setText(stoneEnemyStatT, '法力 ' + eRem + '/' + eAct + ' · 怒气 ' + eRage + '%');
			setText(stoneFriendManaT, fRem + ' / ' + fAct + ' · 怒气 ' + fRage + '%');
			// Update right vertical dual rage pillars (inner track height = 170px, anchored cleanly to bottom y=173; hide when 0%!)
			var erH = Math.max(6, Math.round(170 * eRage / 100));
			setVisible(stoneEnemyRageFill, eRage > 0);
			if (eRage > 0) setRect(stoneEnemyRageFill, 3, 173 - erH, 10, erH);
			setText(stoneEnemyRagePctT, eRage + '%');
			var frH = Math.max(6, Math.round(170 * fRage / 100));
			setVisible(stoneFriendRageFill, fRage > 0);
			if (fRage > 0) setRect(stoneFriendRageFill, 3, 173 - frH, 10, frH);
			setText(stoneFriendRagePctT, fRage + '%');
			var rowsS = [sEnemies, sFriends];
			if (rowsS[stoneCursorRow].length === 0) stoneCursorRow = 1 - stoneCursorRow;
			var curRowLim = Math.min(STONE_SIDE_CAP, rowsS[stoneCursorRow].length);
			if (stoneCursorCol >= curRowLim) stoneCursorCol = Math.max(0, curRowLim - 1);
			for (var sr2 = 0; sr2 < 2; sr2++) {
				var listS = rowsS[sr2];
				var cntS = Math.min(STONE_SIDE_CAP, listS.length);
				var cardWS = cntS >= 8 ? 70 : (cntS === 7 ? 80 : 92);
				var gapS = cntS >= 7 ? 6 : 10;
				var strideS = cardWS + gapS;
				var x0S = 178 + Math.floor((614 - (cntS * cardWS + Math.max(0, cntS - 1) * gapS)) * 0.5);
				for (var sc2 = 0; sc2 < STONE_SIDE_CAP; sc2++) {
					var mo = stoneMinions[sr2][sc2];
					if (sc2 < cntS) {
						var mp = listS[sc2];
						setVisible(mo, true);
						if (mo._w !== cardWS) {
							setRect(mo, x0S + sc2 * strideS, sr2 === 0 ? 34 : 166, cardWS, 114);
							setRect(mo.glow, -7, -7, cardWS + 14, 128);
							setRect(mo.portImg, 15, 2, cardWS - 17, 110);
							setRect(mo.frameImg, 0, 0, cardWS, 114);
							setPos(mo.hpBoxObj, cardWS - 25, 89);
						} else {
							setPos(mo, x0S + sc2 * strideS, sr2 === 0 ? 34 : 166);
						}
						mo.player = mp;
						var isMSel = !!(mp.classList && mp.classList.contains('selected'));
						var isMCan = !!(mp.classList && mp.classList.contains('selectable'));
						var isMHero = (mp === game.me || mp === eLead);
						var isMFoc = (battleZone === 1 && sr2 === stoneCursorRow && sc2 === stoneCursorCol);
						setBoxColors(mo, undefined, isMFoc ? 0xffffec60 : (isMSel ? 0xffffd858 : (isMCan ? 0xff58e0ff : (sr2 === 0 ? 0xdce45848 : 0xdc58c0ff))), (isMFoc || isMSel || isMCan || isMHero) ? 2 : 1);
						if (isMFoc || isMSel || isMCan) {
							setImageKey(mo.glow, 'sg_o', AT('glow_orange'));
							setVisible(mo.glow, true);
						} else if (mp === game.me) {
							setImageKey(mo.glow, 'sg_b', AT('glow_blue'));
							setVisible(mo.glow, true);
						} else {
							setVisible(mo.glow, false);
						}
						var mpTex = loadCharPortrait(mp.name || '', 0, true);
						if (mpTex === -2) setImageKey(mo.portImg, 'sp_pend:' + (mp.name || ''), getCardbackTex().tex);
						else setImageKey(mo.portImg, 'sp:' + _skinVersion + ':' + (mp.name || ''), mpTex);
						setImageKey(mo.frameImg, 'sf:' + (mp.group || 'qun'), campSpriteForGroup(mp.group || 'qun'));
						setText(mo.nameT, toVerticalChars(translateChar(mp.name || '', get, lib), 4));
						setText(mo.actT, String(typeof mp.actcount === 'number' ? mp.actcount : (mp.countCards ? mp.countCards('h') : 0)));
						setText(mo.hpT, String(mp.hp | 0));
					} else {
						setVisible(mo, false);
						mo.player = null;
					}
				}
			}
		}

		if (connectLobbyActive) {
			setText(connectStatusT, (ui.iptext && ui.iptext.textContent) ? ui.iptext.textContent : '输入联机地址');
			setText(connectAddrT, (ui.ipnode && ui.ipnode.textContent) ? ui.ipnode.textContent : (readCfg().last_ip || '127.0.0.1:8080'));
			var curNick = (lib && lib.config && lib.config.connect_nickname) || readCfg().connect_nickname || '无名玩家';
			setText(connectNickT, '昵称: ' + String(curNick).slice(0, 10));
			var hasRoomCtrls = !!(_status.waitingForPlayer || ui.startbutton || ui.readybutton || ui.connectMenuContainer ||
				(game && game.online) || (ui.create && ui.create.connectRooms && ui.roomlist));
			setVisible(connectRoomRowObj, hasRoomCtrls);
		} else {
			setVisible(connectRoomRowObj, false);
		}

		// Stage C1: Mode Quick-Action Strip (`ui.wuxie`, `ui.single_swap`, `ui.zhadan_button`, `ui.versushs`/2v2, Guozhan 鏖战, Boss damage, Single reserve, Chess gold, Brawl score)
		var showModeStrip = !mainMenuOpen && !connectLobbyActive && !brawlLobbyActive && !stoneBoardActive;
		var wuxieNode = (showModeStrip && ui && ui.wuxie && (!ui.wuxie.style || ui.wuxie.style.display !== 'none') &&
			(!ui.wuxie.classList || !ui.wuxie.classList.contains('hidden'))) ? ui.wuxie : null;
		if (wuxieNode && !chessBoardActive) {
			var noWx = !!(_status.no_wuxie || (wuxieNode.classList && wuxieNode.classList.contains('glow')) ||
				(wuxieNode.textContent && wuxieNode.textContent.indexOf('已') >= 0));
			setVisible(modeWuxieObj, true);
			setBoxColors(modeWuxieObj, noWx ? 0xe8244260 : 0xd8221b14, noWx ? 0xff7cd2ff : 0x88b49456, 1);
			setText(modeWuxieT, noWx ? '已免无懈' : '不无懈', noWx ? 0xffa8e8ff : 0xffe8dcc4);
		} else {
			setVisible(modeWuxieObj, false);
		}

		var ctxShow = false, ctxLbl = '', ctxAct = '', ctxBg = 0xd8221b14, ctxBc = 0x88b49456, ctxFg = 0xfff5e6c4;
		if (showModeStrip) {
			var swapNode = (ui && ui.single_swap && (!ui.single_swap.style || ui.single_swap.style.display !== 'none')) ? ui.single_swap : null;
			var zhadanNode = (ui && ui.zhadan_button && (!ui.zhadan_button.style || ui.zhadan_button.style.display !== 'none')) ? ui.zhadan_button : null;
			var hasAllyCards = false;
			if (curMode === 'versus' || curMode === 'brawl' || (ui && ui.versushs)) {
				if (game && game.me && Array.isArray(game.players)) {
					for (var ai2 = 0; ai2 < game.players.length; ai2++) {
						var ap2 = game.players[ai2];
						if (ap2 && ap2 !== game.me && (!ap2.isDead || !ap2.isDead()) &&
						    ((typeof game.me.isFriendOf === 'function' && game.me.isFriendOf(ap2)) ||
						     (ap2.side !== undefined && game.me.side !== undefined && ap2.side === game.me.side))) {
							hasAllyCards = true; break;
						}
					}
				}
			}
			if (zhadanNode) {
				var zdGlow = !!(zhadanNode.classList && zhadanNode.classList.contains('glow'));
				ctxShow = true; ctxAct = 'zhadan';
				ctxLbl = zdGlow ? '炸弹就绪' : '激活炸弹';
				ctxBg = zdGlow ? 0xee7a241a : 0xd8322214;
				ctxBc = zdGlow ? 0xffffd060 : 0xbbe09c48;
				ctxFg = zdGlow ? 0xfffff4b8 : 0xfff5d8a0;
			} else if (swapNode && !chessBoardActive) {
				ctxShow = true; ctxAct = 'single_swap'; ctxLbl = '切换武将';
				ctxBg = 0xd81f3848; ctxBc = 0xbb6cc8ff; ctxFg = 0xffd8f4ff;
			} else if (hasAllyCards && !chessBoardActive) {
				ctxShow = true; ctxAct = 'ally_hand'; ctxLbl = '队友手牌';
				ctxBg = 0xd820382a; ctxBc = 0xaa74da98; ctxFg = 0xffd8ffe4;
			} else if (_status._aozhan) {
				ctxShow = true; ctxAct = 'aozhan_info'; ctxLbl = '鏖战中';
				ctxBg = 0xee6e1c16; ctxBc = 0xffffb858; ctxFg = 0xffffe8a8;
			} else if (curMode === 'boss' && typeof _status.damageCount === 'number') {
				ctxShow = true; ctxAct = ''; ctxLbl = '伤害:' + (_status.damageCount | 0);
				ctxBg = 0xd83a1c16; ctxBc = 0xaae87c5c; ctxFg = 0xffffdcd0;
			} else if (curMode === 'single' && game && game.me) {
				var myRes = (game.me.storage && Array.isArray(game.me.storage.character_list)) ? game.me.storage.character_list.length
					: (Array.isArray(_status.characterlist) ? Math.floor(_status.characterlist.length / 2) : 0);
				var enP = game.enemy || (game.players && game.players[1]);
				var enRes = (enP && enP.storage && Array.isArray(enP.storage.character_list)) ? enP.storage.character_list.length : myRes;
				ctxShow = true; ctxAct = ''; ctxLbl = '备 ' + myRes + ':' + enRes;
				ctxBg = 0xd8282218; ctxBc = 0x99caa058; ctxFg = 0xfff0e2c0;
			} else if (curMode === 'chess' && game && game.data && typeof game.data.money === 'number' && !chessBoardActive) {
				ctxShow = true; ctxAct = ''; ctxLbl = '金' + (game.data.money | 0) + ' 尘' + (game.data.dust | 0);
				ctxBg = 0xd82a2314; ctxBc = 0xaae8c458; ctxFg = 0xffffec9c;
			} else if (curMode === 'brawl' && game && game.me && game.me.storage && typeof game.me.storage.huanhua_lingli === 'number') {
				ctxShow = true; ctxAct = ''; ctxLbl = '灵力 ' + (game.me.storage.huanhua_lingli | 0);
				ctxBg = 0xd82c2040; ctxBc = 0xaa9e7ce8; ctxFg = 0xffe4d8ff;
			}
		}
		setVisible(modeCtxObj, ctxShow);
		modeCtxObj.action = ctxAct;
		if (ctxShow) {
			setBoxColors(modeCtxObj, ctxBg, ctxBc, 1);
			setText(modeCtxT, ctxLbl, ctxFg);
		}
		if (allyHandOpen) refreshAllyHandModal(nn);

		// Sync 2..8 seats in exact Shousha arch order (hidden when special mode board owns the arena!)
		var oppList = [];
		var cur = game.me && (game.me.nextSeat || game.me.next);
		var guard = 0;
		while (cur && cur !== game.me && guard++ < 16) {
			oppList.push(cur);
			cur = cur.nextSeat || cur.next;
		}
		var totalPlayers = Math.min(8, 1 + oppList.length);
		layoutShoushaSeatGeometry(meSeat, getShoushaPlayerRect(0, totalPlayers), 'me:' + totalPlayers);
		var hideEmptyTafangMe = (curMode === 'tafang' && (!game.me || !game.me.name));
		var meFocused = ((battleZone === 1 || dlgTargetPickFocus) && focusSeatIdx === oppList.length && game.me && game.me.classList &&
			(game.me.classList.contains('selectable') || game.me.classList.contains('selected')));
		syncShoushaSeat(meSeat, (connectLobbyActive || hideEmptyTafangMe ? null : game.me), meFocused, nowMs, nn);
		for (var oi = 0; oi < MAX_OPP_SEATS; oi++) {
			if (!chessBoardActive && !stoneBoardActive && !connectLobbyActive && oi < oppList.length) {
				layoutShoushaSeatGeometry(seatPool[oi], getShoushaPlayerRect(oi + 1, totalPlayers), oi + ':' + totalPlayers);
				syncShoushaSeat(seatPool[oi], oppList[oi], oi === focusSeatIdx, nowMs, nn);
			} else {
				syncShoushaSeat(seatPool[oi], null, false, nowMs, nn);
			}
		}

		// Bottom-right Phase Ribbon + Auto AI button + Sort label
		var ev = _status.event;
		var phaseKey = '';
		var evScan = ev, pg = 0;
		while (evScan && pg++ < 8) {
			if (evScan.name === 'phaseZhunbei') { phaseKey = 'phase_start'; break; }
			if (evScan.name === 'phaseJudge')   { phaseKey = 'phase_judge'; break; }
			if (evScan.name === 'phaseDraw')    { phaseKey = 'phase_draw'; break; }
			if (evScan.name === 'phaseUse')     { phaseKey = 'phase_use'; break; }
			if (evScan.name === 'phaseDiscard') { phaseKey = 'phase_discard'; break; }
			if (evScan.name === 'phaseJieshu')  { phaseKey = 'phase_end'; break; }
			evScan = evScan._parent || (typeof evScan.getParent === 'function' ? evScan.getParent() : null);
		}
		// Authentic Match Start Opening: 60 FPS full-screen 战火 rising fireballs & glowing embers (`战火_背景`) + `game_start.mp3` +「对局开始」!
		if ((game.roundNumber | 0) === 0 && activeDlgCount > 0) {
			_matchStartFxPlayed = false;
		} else if (!_matchStartFxPlayed && !mainMenuOpen && !connectLobbyActive && !brawlLobbyActive &&
		           !isAnyModalOpen() && activeDlgCount === 0 && (game.roundNumber | 0) >= 1 &&
		           game.players && game.players.length >= 2 && game.me && game.me.name) {
			_matchStartFxPlayed = true;
			if (activeVfxLevel >= 1) {
				spawnZhanhuoBurst(true);
				setText(turnStartObj.t, '对 局 开 始', 0xffffec98);
				setVisible(turnStartObj, true);
				turnStartObj.until = nowMs + 1300;
			}
			playEffectSfx('game_start', 205);
		}
		// Ambient live「战火」rising fireballs & embers when zhanhuo_bg.jpg tablecloth is selected!
		if (_matchStartFxPlayed && activeBgFile === 'zhanhuo_bg.jpg' && activeVfxLevel >= 2 &&
		    !isAnyModalOpen() && !mainMenuOpen && (nowMs - lastAmbientZhanhuoMs) > 5400) {
			lastAmbientZhanhuoMs = nowMs;
			spawnZhanhuoBurst(false);
		}
		var isMyTurnNow = !!(_status.currentPhase && game.me && _status.currentPhase === game.me);
		if (isMyTurnNow !== prevIsMyTurn) {
			if (isMyTurnNow && !isAnyModalOpen() && activeVfxLevel >= 1 && game.roundNumber >= 1 && _orderingCount === 0 && (!turnStartObj._vis || nowMs >= turnStartObj.until)) {
				setText(turnStartObj.t, '回合开始', 0xfffff2b0);
				setVisible(turnStartObj, true);
				turnStartObj.until = nowMs + 760;
			}
			if (isMyTurnNow && game.roundNumber >= 1 && typeof __nn.gc_hint === 'function') __nn.gc_hint();
		}
		prevIsMyTurn = isMyTurnNow;
		if (phaseKey && isMyTurnNow) {
			setImageKey(phaseRibbonImg, phaseKey, AT(phaseKey));
		} else {
			setVisible(phaseRibbonImg, false);
		}
		setImageKey(autoSideImg, _status.auto ? 'auto_on' : 'auto_off', _status.auto ? AT('btn_auto') : AT('btn_auto_off'));
		setText(autoTopTxt, _status.auto ? '取消托管' : '智能托管', _status.auto ? 0xff7ce0ff : 0xfffaf2de);

		// Me hand/limit + `'hs'` special zone cards (木牛流马 `muniu` etc.) + skills (`x=140..222`) + 6-slot equip dock
		var trueHandCards = (game.me && typeof game.me.getCards === 'function') ? game.me.getCards('h') : [];
		var handCards = (game.me && typeof game.me.getCards === 'function') ? game.me.getCards('hs') : [];
		var rawLim = (game.me && typeof game.me.getHandcardLimit === 'function') ? Number(game.me.getHandcardLimit()) : NaN;
		var handLim = isFinite(rawLim) ? Math.max(0, rawLim | 0) : ((game.me && isFinite(game.me.hp)) ? Math.max(0, game.me.hp | 0) : 0);
		setText(meHandLimT, trueHandCards.length + '/' + handLim, trueHandCards.length > handLim ? 0xffff6a58 : 0xfff0d8a0);

		var rawCtrls = ui.controls || [];
		var skillCtrls = [], actionCtrls = [];
		for (var rci = 0; rci < rawCtrls.length; rci++) {
			var cn = rawCtrls[rci];
			if (!cn || cn === ui.confirm) continue;
			if (cn.classList && (cn.classList.contains('hidden') || cn.classList.contains('removing'))) continue;
			if (cn.style && cn.style.display === 'none') continue;
			var isSkillBar = (cn === ui.skills || cn === ui.skills2 || cn === ui.skills3);
			var sub = (cn.childNodes && cn.childNodes.length > 0) ? cn.childNodes : [cn];
			for (var sci = 0; sci < sub.length; sci++) {
				var sc = sub[sci];
				if (!sc) continue;
				if (sc.classList && (sc.classList.contains('hidden') || sc.classList.contains('removing'))) continue;
				if (sc.style && sc.style.display === 'none') continue;
				var lbl = stripHtml(sc.textContent || '');
				if (!lbl) continue;
				if (isSkillBar) skillCtrls.push({ node: sc, label: lbl, active: true });
				else actionCtrls.push({ node: sc, label: lbl, kind: 'ctrl' });
			}
		}
		if (!brawlLobbyActive && brawlStartBtn && !(brawlStartBtn.style && brawlStartBtn.style.display === 'none')) {
			actionCtrls.push({ node: brawlStartBtn, label: '开始乱斗', kind: 'dom_btn' });
		}
		if (isConnectRooms && ui.createRoomButton && !(ui.createRoomButton.style && ui.createRoomButton.style.display === 'none')) {
			actionCtrls.push({ node: ui.createRoomButton, label: '创建房间', kind: 'dom_btn' });
		}
		// Add passive display names of `game.me`'s own skills below active skill buttons (up to 7 slots so Guozhan dual-general + 亮将/标记/合纵/重铸 never truncate!)
		var dispSkills = skillCtrls.slice(0, MAX_SKILLS);
		if (game.me && typeof game.me.getSkills === 'function' && dispSkills.length < 4) {
			var ownSk = [];
			try { ownSk = game.me.getSkills(null, false, false) || []; } catch (e) {}
			for (var os = 0; os < ownSk.length && dispSkills.length < 4; os++) {
				var osk = ownSk[os];
				var oLbl = (get && get.translation) ? get.translation(osk) : '';
				if (!oLbl || oLbl === osk || oLbl.length > 4) continue;
				var dup = false;
				for (var d = 0; d < dispSkills.length; d++) if (dispSkills[d].label === oLbl) dup = true;
				if (!dup) dispSkills.push({ node: null, label: oLbl, active: false });
			}
		}
		for (var skSlot = 0; skSlot < MAX_SKILLS; skSlot++) {
			var skO = meSkillPool[skSlot];
			if (skSlot < dispSkills.length) {
				var ds = dispSkills[skSlot];
				setVisible(skO, true);
				skO.ctrlNode = ds.node;
				skO.isActive = ds.active;
				var isSkSel = !!(ds.node && ds.node.classList && ds.node.classList.contains('selected'));
				var isSkFoc = (battleZone === 2 && skSlot === focusSkillIdx && ds.active);
				// Active ready = luminous jade plaque (`skill_btn`); selected = jade + golden glow; passive = crisp pewter-slate bevel (`skill_btn_active`)!
				setImageKey(skO.img, ds.active ? 'skn' : 'skp', ds.active ? AT('skill_btn') : AT('skill_btn_active'));
				setVisible(skO.glow, ds.active && isSkSel);
				setBoxColors(skO, undefined, isSkSel ? 0xffffe070 : (isSkFoc ? 0xff58e0ff : 0x00000000), (isSkSel || isSkFoc) ? 2 : 0);
				setText(skO.t, ds.label.slice(0, 4), ds.active ? (isSkSel ? 0xfffff498 : 0xffffffff) : 0xfffff4dc);
			} else {
				setVisible(skO, false);
				setVisible(skO.glow, false);
				skO.ctrlNode = null;
			}
		}

		// Sync 12-slot Sliding Ten-Year Hand Row (`x=228..710, y=420`, `80x114` cards!)
		totalHandCount = handCards.length;
		if (totalHandCount <= MAX_HAND) handOffset = 0;
		else handOffset = Math.max(0, Math.min(totalHandCount - MAX_HAND, handOffset));
		if (focusHandIdx >= totalHandCount) focusHandIdx = Math.max(0, totalHandCount - 1);
		var visHand = Math.min(MAX_HAND, totalHandCount - handOffset);
		var cw = 80, ch = 114, areaX = 228, areaW = 482;
		var step = cw + 4;
		if (visHand > 1) {
			var maxStep = Math.floor((areaW - cw) / (visHand - 1));
			if (maxStep < step) step = Math.max(30, maxStep);
		}
		var totalW = visHand > 0 ? (cw + (visHand - 1) * step) : 0;
		var startX = areaX + Math.floor((areaW - totalW) * 0.5);
		var anyHandSelectable = false;
		for (var ahs = 0; ahs < handCards.length; ahs++) {
			if (handCards[ahs] && handCards[ahs].classList && (handCards[ahs].classList.contains('selectable') || handCards[ahs].classList.contains('selected'))) {
				anyHandSelectable = true; break;
			}
		}
		_handAnimActive = false;
		for (var hsi = 0; hsi < MAX_HAND; hsi++) {
			var ho = handPool[hsi];
			var cardIdx = handOffset + hsi;
			if (cardIdx < totalHandCount) {
				var cObj = handCards[cardIdx];
				setVisible(ho, true);
				ho.cardObj = cObj;
				var sel = !!(cObj.classList && cObj.classList.contains('selected'));
				var can = !!(cObj.classList && cObj.classList.contains('selectable'));
				var foc = (cardIdx === focusHandIdx);
				ho.selected = sel; ho.selectable = can; ho.focused = foc;
				var hy = sel ? 402 : (foc ? 414 : 420);
				var targetHx = startX + hsi * step;
				ho._tx = targetHx; ho._ty = hy;
				var drawHx = targetHx, drawHy = hy;
				if (handAnimMap) {
					var hSt = handAnimMap.get(cObj);
					if (!hSt) {
						hSt = { x: targetHx + 18, y: hy + 26 };
						handAnimMap.set(cObj, hSt);
					}
					var ddxH = targetHx - hSt.x, ddyH = hy - hSt.y;
					hSt.x = Math.abs(ddxH) < 0.6 ? targetHx : (hSt.x + ddxH * 0.30);
					hSt.y = Math.abs(ddyH) < 0.6 ? hy : (hSt.y + ddyH * 0.30);
					if (Math.abs(targetHx - hSt.x) >= 0.6 || Math.abs(hy - hSt.y) >= 0.6) _handAnimActive = true;
					drawHx = Math.round(hSt.x);
					drawHy = Math.round(hSt.y);
				}
				setPos(ho, drawHx, drawHy);
				var hz = sel ? 16 : (foc ? 15 : 14);
				if (ho._z !== hz) { ho._z = hz; B.setU32(ho.id, P.Z_INDEX, hz); }
				var ca = loadCardArt(cObj);
				setImageKey(ho.artImg, ca.key, ca.tex);
				// Exact original `nn_ui_shousha.c:8308-8315`: golden 9-slice `card_select` ON TOP ONLY for selected cards;
				// crisp sky-blue rim for unselected D-Pad focused playable cards so selected vs focused are unmistakably distinct!
				setVisible(ho.glow, sel);
				setVisible(ho.focObj, foc && !sel && can);
				setVisible(ho.dimObj, anyHandSelectable && !can && !sel);
				setText(ho.numT, cardNumStr(cObj.number), suitColor(cObj.suit));
				setText(ho.suitT, suitSymbol(cObj.suit), suitColor(cObj.suit));
				setText(ho.nameT, ca.isTenYear ? '' : toVerticalChars(get.translation(cObj.name), 4), 0xff3b2b20);
				var gTag = '';
				if (cObj.gaintag && cObj.gaintag.length > 0) {
					for (var gti = 0; gti < cObj.gaintag.length; gti++) {
						var rawGt = String(cObj.gaintag[gti] || '');
						if (!rawGt || rawGt.charAt(0) === '_' || rawGt === 'invi' || rawGt === 'invisible') continue;
						var trGt = stripHtml(get.translation(rawGt));
						// Upstream Noname hides internal gaintags by translating them to `"invisible"` — never render ASCII/internal tags!
						if (!trGt || trGt === 'invisible' || trGt === 'invi' || /^[a-zA-Z0-9_:\-\s]+$/.test(trGt)) continue;
						gTag = trGt.slice(0, 4);
						break;
					}
				}
				if (!gTag && trueHandCards.indexOf(cObj) < 0) {
					var sZoneName = (cObj.parentNode && cObj.parentNode.name) ? stripHtml(get.translation(cObj.parentNode.name)) : '';
					gTag = (sZoneName && !/^[a-zA-Z0-9_:\-\s]+$/.test(sZoneName)) ? sZoneName.slice(0, 4) : '特牌';
				}
				if (!gTag && !ca.isTenYear && lib.card && lib.card[cObj.name] && lib.card[cObj.name].distance && lib.card[cObj.name].distance.attackFrom) {
					gTag = '范围' + (1 - lib.card[cObj.name].distance.attackFrom);
				}
				setText(ho.tagT, gTag);
			} else {
				setVisible(ho, false);
				ho.cardObj = null;
				ho.selected = false; ho.selectable = false; ho.focused = false;
			}
		}
		var showScroll = totalHandCount > MAX_HAND;
		setVisible(handPrevObj, showScroll && handOffset > 0);
		setVisible(handNextObj, showScroll && handOffset + MAX_HAND < totalHandCount);
		setVisible(handRangeObj, showScroll);
		if (showScroll) setText(handRangeT, (handOffset + 1) + '-' + (handOffset + visHand) + '/' + totalHandCount);

		// Active Dialog Detection:
		// (A) Guanxing / Qixing / Gongxin (`chooseToMove` & `chooseToMove_new`),
		// (B) `choosePlayerCard` / `discardPlayerCard` / `gainPlayerCard` Parchment Scroll,
		// (C) Standard/Free/Boss(`noopen`)/3v3(`chooseCharacterDouble`)/Brawl/Connect/DialogControl Overlay
		var activeDialog = resolveActiveDialog(ui, ev);
		var isGuanxing = !!(ev && (ev.name === 'chooseToMove' || ev.name === 'chooseToMove_new') && activeDialog && activeDialog.content);
		var isZonePick = false;
		if (!isGuanxing && ev && (ev.name === 'choosePlayerCard' || ev.name === 'discardPlayerCard' || ev.name === 'gainPlayerCard') &&
			activeDialog && activeDialog.buttons && activeDialog.buttons.length > 0) {
			isZonePick = true;
		}
		moveActive = isGuanxing;
		zonePickActive = isZonePick;
		setVisible(scrollBackdropObj, isGuanxing || isZonePick);
		setVisible(scrollOverlayObj, isGuanxing);
		setVisible(zoneScrollObj, isZonePick);

		if (isGuanxing) {
			moveIsNew = (ev.name === 'chooseToMove_new');
			if (moveLastEv !== ev || (moveTopList.length === 0 && moveBotList.length === 0)) {
				moveLastEv = ev;
				moveTopList = []; moveBotList = []; moveRow = 0; moveIdx = 0; moveSwapSel = null;
				var conts = getMoveContainers(ev, activeDialog);
				if (conts[0] && conts[0].childNodes && conts[0].childNodes.length > 0) moveTopList = conts[0].childNodes.slice();
				if (conts[1] && conts[1].childNodes && conts[1].childNodes.length > 0) moveBotList = conts[1].childNodes.slice();
				if (moveTopList.length === 0 && moveBotList.length === 0 && Array.isArray(ev.list)) {
					var l0 = Array.isArray(ev.list[0] && ev.list[0][0]) ? ev.list[0][0] : ev.list[0];
					var l1 = Array.isArray(ev.list[0] && ev.list[0][1]) ? ev.list[0][1] : ev.list[1];
					if (l0 && Array.isArray(l0[1])) moveTopList = l0[1].slice();
					if (l1 && Array.isArray(l1[1])) moveBotList = l1[1].slice();
				}
				syncMoveDomState(nn);
			}
			var zLbl0 = '置于牌堆顶', zLbl1 = '置于牌堆底';
			if (Array.isArray(ev.list)) {
				var r0Spec = Array.isArray(ev.list[0] && ev.list[0][0]) ? ev.list[0][0] : ev.list[0];
				var r1Spec = Array.isArray(ev.list[0] && ev.list[0][1]) ? ev.list[0][1] : ev.list[1];
				if (r0Spec && typeof r0Spec[0] === 'string' && r0Spec[0]) zLbl0 = stripHtml(r0Spec[0]).slice(0, 6);
				if (r1Spec && typeof r1Spec[0] === 'string' && r1Spec[0]) zLbl1 = stripHtml(r1Spec[0]).slice(0, 6);
			}
			setText(moveTopTitle, zLbl0);
			setText(moveBotTitle, zLbl1);
			var gxTitle = (ev.prompt ? stripHtml(ev.prompt) : '观星：请调整牌序');
			setText(scrollTitleT, gxTitle.slice(0, 26));
			setText(moveTopLbl, '(' + moveTopList.length + '张)');
			setText(moveBotLbl, '(' + moveBotList.length + '张)');
			setImageKey(moveConfirmImg, moveOkAllowed ? 'mc_ok' : 'mc_dis', moveOkAllowed ? AT('btn_primary') : AT('btn_primary_disabled'));
			setVisible(moveCancelObj, !ev.forced);
			var lists = [moveTopList, moveBotList];
			for (var r2 = 0; r2 < 2; r2++) {
				var arr2 = lists[r2];
				var cnt2 = Math.min(MOVE_ROW_CAP, arr2.length);
				var mCardW = 70, mTrayX = 172, mTrayW = 500;
				var mStep = mCardW + 6;
				if (cnt2 > 1) {
					var mMaxStep = Math.floor((mTrayW - mCardW) / (cnt2 - 1));
					if (mMaxStep < mStep) mStep = Math.max(40, mMaxStep);
				}
				var mRowW = cnt2 > 0 ? (mCardW + (cnt2 - 1) * mStep) : 0;
				var xBase = mTrayX + Math.floor((mTrayW - mRowW) * 0.5);
				for (var c2 = 0; c2 < MOVE_ROW_CAP; c2++) {
					var mcObj = moveCards[r2][c2];
					if (c2 < cnt2) {
						var cardNode = arr2[c2];
						var cardData = (cardNode && cardNode.link) ? cardNode.link : cardNode;
						setVisible(mcObj, true);
						setPos(mcObj, xBase + c2 * mStep, r2 === 0 ? 80 : 240);
						var mca = loadCardArt(cardData);
						setImageKey(mcObj.artImg, mca.key, mca.tex);
						setText(mcObj.numT, cardNumStr(cardData && cardData.number), suitColor(cardData && cardData.suit));
						setText(mcObj.suitT, suitSymbol(cardData && cardData.suit), suitColor(cardData && cardData.suit));
						setText(mcObj.ordT, String(c2 + 1));
						var isSwapArmed = !!(moveSwapSel && moveSwapSel.r === r2 && moveSwapSel.c === c2);
						setVisible(mcObj.glow, isSwapArmed || (r2 === moveRow && c2 === moveIdx));
					} else setVisible(mcObj, false);
				}
			}
		} else {
			moveLastEv = null;
			moveSwapSel = null;
		}

		if (isZonePick) {
			var zpTitle = ev.prompt ? stripHtml(ev.prompt) : '请选择目标的一张牌';
			setText(zoneTitleT, zpTitle.slice(0, 28));
			var zBuckets = [[], [], []];
			for (var zbi = 0; zbi < activeDialog.buttons.length; zbi++) {
				var zb = activeDialog.buttons[zbi];
				var cardLink = zb && zb.link;
				var pos = (cardLink && get.position) ? get.position(cardLink) : 'h';
				if (pos === 'e') zBuckets[1].push(zb);
				else if (pos === 'j') zBuckets[2].push(zb);
				else zBuckets[0].push(zb);
			}
			// Keep hardware zone focus on a non-empty row
			if (zBuckets[focusZoneRow].length === 0) {
				for (var zfr = 0; zfr < 3; zfr++) if (zBuckets[zfr].length > 0) { focusZoneRow = zfr; break; }
			}
			if (focusZoneCol >= zBuckets[focusZoneRow].length) focusZoneCol = Math.max(0, zBuckets[focusZoneRow].length - 1);
			for (var zr2 = 0; zr2 < 3; zr2++) {
				var zbList = zBuckets[zr2];
				var zCnt = Math.min(ZONE_ROW_CAP, zbList.length);
				var zCardW = 64, zTrayX = 172, zTrayW = 500;
				var zStep = zCardW + 8;
				if (zCnt > 1) {
					var zMaxStep = Math.floor((zTrayW - zCardW) / (zCnt - 1));
					if (zMaxStep < zStep) zStep = Math.max(30, zMaxStep);
				}
				var zRowW = zCnt > 0 ? (zCardW + (zCnt - 1) * zStep) : 0;
				var zBaseX = zTrayX + Math.floor((zTrayW - zRowW) * 0.5);
				for (var zc2 = 0; zc2 < ZONE_ROW_CAP; zc2++) {
					var zco = zoneRowCards[zr2][zc2];
					if (zc2 < zCnt) {
						var btn = zbList[zc2];
						var lnk = btn.link;
						setVisible(zco, true);
						setPos(zco, zBaseX + zc2 * zStep, 59 + zr2 * 106);
						zco.btnNode = btn;
						var isZSel = !!(btn.classList && btn.classList.contains('selected'));
						var isZFoc = (zr2 === focusZoneRow && zc2 === focusZoneCol);
						setVisible(zco.glow, isZSel || isZFoc);
						var isZBlank = !!(btn.classList && btn.classList.contains('blank')) || (zr2 === 0 && !ev.visible);
						if (isZBlank) {
							var zcb = getCardbackTex();
							setImageKey(zco.artImg, zcb.key, zcb.tex);
							setText(zco.numT, ''); setText(zco.suitT, '');
						} else {
							var zca = loadCardArt(lnk);
							setImageKey(zco.artImg, zca.key, zca.tex);
							setText(zco.numT, cardNumStr(lnk && lnk.number), suitColor(lnk && lnk.suit));
							setText(zco.suitT, suitSymbol(lnk && lnk.suit), suitColor(lnk && lnk.suit));
						}
					} else {
						setVisible(zco, false);
						zco.btnNode = null;
					}
				}
			}
		}

		// Standard / Free Choose-Character, 3v3 Double Draft, Brawl Scenarios, Connect Rooms, DialogControl, Tafang, Stone `.deckitem`
		var rawDlgList = null;
		var dlgKind = 'button';
		if (isDoubleDraft) {
			dlgKind = 'double_avatar';
			rawDlgList = [];
			if (ev.deciding) {
				var frs = Array.isArray(ev.friend) ? ev.friend : [];
				for (var dfi2 = 0; dfi2 < frs.length; dfi2++) if (frs[dfi2]) rawDlgList.push(frs[dfi2]);
			} else {
				for (var avi = 0; avi < ev.avatars.length; avi++) {
					var av = ev.avatars[avi];
					if (av && !(av.classList && av.classList.contains('moved'))) rawDlgList.push(av);
				}
			}
		} else if (isConnectRooms) {
			dlgKind = 'connect_room';
			rawDlgList = ui.rooms;
		} else if (activeDialog && activeDialog.buttons && activeDialog.buttons.length > 0) {
			rawDlgList = activeDialog.buttons;
		} else if (!brawlLobbyActive && brawlPackNodes && brawlPackNodes.length > 0) {
			dlgKind = 'brawl';
			rawDlgList = brawlPackNodes;
		} else if (domBtnNodes && domBtnNodes.length > 0) {
			rawDlgList = domBtnNodes;
		} else if (stoneDeckNodes && stoneDeckNodes.length > 0) {
			dlgKind = 'stone_deck';
			rawDlgList = stoneDeckNodes;
		} else if (dlgCtrlNodes && dlgCtrlNodes.length > 0) {
			dlgKind = 'dialogcontrol';
			rawDlgList = dlgCtrlNodes;
		}
		var hasDlgBtns = !isGuanxing && !isZonePick && !brawlLobbyActive && !!(rawDlgList && rawDlgList.length > 0);
		var isPreGameCenter = false;
		var isBtnTargetDlg = !!(hasDlgBtns && ev && ev.name === 'chooseButtonTarget' && dlgKind === 'button');
		dlgTargetPickActive = isBtnTargetDlg;
		setVisible(dlgBackdropObj, hasDlgBtns && !isBtnTargetDlg);
		setVisible(dlgOverlayObj, hasDlgBtns);
		setVisible(autoBannerObj, !!_status.auto && !hideCombatFx && !hasDlgBtns && !connectLobbyActive && !brawlLobbyActive);
		activeDlgCount = 0;
		dlgIsInteractive = false;
		var isStaticViewDlg = false;
		var isControlOverDlg = false;
		if (hasDlgBtns) {
			var dlgRefKey = isDoubleDraft ? ev : (isConnectRooms ? ui.roombase : activeDialog);
			if (lastDlgRef !== dlgRefKey) {
				lastDlgRef = dlgRefKey;
				dlgPage = 0;
				focusDlgIdx = 0;
				dlgGroupFilter = 'all';
				dlgCtrlFocus = false;
				dlgTargetPickFocus = false;
				prevCustomCtrlReady = false;
			}
			var rawBtns = rawDlgList;
			var isCharDlg = (dlgKind === 'double_avatar') ||
				(rawBtns.length > 0 && typeof rawBtns[0].link === 'string' && !!(lib.character && lib.character[rawBtns[0].link]));
			var isTafangDlg = (curMode === 'tafang' && rawBtns.length > 0 && rawBtns[0].count !== undefined);
			var isPaginatedDlg = !!(activeDialog && activeDialog.paginationMap && activeDialog.paginationMap.size > 0);
			var isFreeCharDlg = !!(isCharDlg && !isTafangDlg && dlgKind !== 'double_avatar' &&
				(rawBtns.length > 12 || (activeDialog && typeof activeDialog.getCurrentCapt === 'function')));
			var isLargeFree = isFreeCharDlg;
			dlgFilterActive = isLargeFree;

			// Static non-interactive display dialog:
			//   1. `chooseControl` with an open display dialog (e.g. 界左慈 `rehuashen`, 知己知彼, 先驱, 军令)
			//   2. Any non-`chooseButton` event (`chooseBool` e.g. 国战君主替换, `chooseTarget`, `chooseToDiscard`, `chooseCard`, `chooseCardTarget`, `chooseToUse`, `chooseToRespond`, `phase`) displaying reference cards/portraits — keep promptBar, controls & hand/target interaction alive!
			isControlOverDlg = !!(ev && ev.name === 'chooseControl' && actionCtrls.length > 0);
			if (isControlOverDlg && battleZone !== 4) {
				battleZone = 4;
				focusCtrlIdx = 0;
			}
			isStaticViewDlg = isControlOverDlg || !!(dlgKind === 'button' && !isTafangDlg && ev &&
				ev.name !== 'chooseButton' && ev.name !== 'chooseButtonTarget' &&
				(ev.name === 'chooseBool' || ev.name === 'chooseTarget' || ev.name === 'chooseToDiscard' ||
				 ev.name === 'chooseToUse' || ev.name === 'chooseToRespond' || ev.name === 'chooseCard' ||
				 ev.name === 'chooseCardTarget' || ev.type === 'phase') &&
				!ev.chooseButton);
			dlgIsInteractive = !isStaticViewDlg;

			// Filter hidden / .nodisplay / brawl _nostart buttons & faction filter in 自由选将 (cached for large free-pick lists!).
			// CRITICAL: Upstream `characterDialog` (`isFreeCharDlg`) AND `addPagination` dialogs (`isPaginatedDlg`, e.g. 左慈/界左慈 化身)
			// mark off-page characters `.nodisplay` — ignore those HTML-only hides so ALL Huashen / free-pick heroes appear cleanly!
			var reuseFilt = isFreeCharDlg && _filtDlgRef === dlgRefKey && _filtRawLen === rawBtns.length && _filtGrp === dlgGroupFilter;
			if (!reuseFilt) {
				_filteredDlgBtns = [];
				for (var fb = 0; fb < rawBtns.length; fb++) {
					var bNode = rawBtns[fb];
					if (!bNode) continue;
					if (!isFreeCharDlg && !isPaginatedDlg) {
						if (bNode.style && bNode.style.display === 'none') continue;
						if (bNode.classList && bNode.classList.contains('nodisplay')) continue;
					}
					if (dlgKind === 'brawl' && bNode._nostart) continue;
					if (isLargeFree && dlgGroupFilter !== 'all') {
						var cd = lib.character[bNode.link];
						var bg = cd && (cd.group || cd[1]);
						var matchGrp = (bg === dlgGroupFilter);
						if (!matchGrp && cd) {
							var dg = Array.isArray(cd.doubleGroup) ? cd.doubleGroup : null;
							if (dg && dg.indexOf(dlgGroupFilter) >= 0) matchGrp = true;
							if (!matchGrp) {
								var ctags = Array.isArray(cd.trashBin) ? cd.trashBin : (Array.isArray(cd[4]) ? cd[4] : null);
								if (ctags) {
									for (var cti = 0; cti < ctags.length; cti++) {
										if (typeof ctags[cti] === 'string' && ctags[cti].indexOf('doublegroup:') === 0 && ctags[cti].indexOf(dlgGroupFilter) >= 0) {
											matchGrp = true; break;
										}
									}
								}
							}
						}
						if (!matchGrp) continue;
					}
					_filteredDlgBtns.push(bNode);
				}
				if (isFreeCharDlg) { _filtDlgRef = dlgRefKey; _filtRawLen = rawBtns.length; _filtGrp = dlgGroupFilter; }
				else { _filtDlgRef = null; }
			}
			activeDlgCount = _filteredDlgBtns.length;
			var totalPages = Math.max(1, Math.ceil(_filteredDlgBtns.length / DLG_PAGE_SIZE));
			if (dlgPage >= totalPages) dlgPage = totalPages - 1;
			var pageStart = dlgPage * DLG_PAGE_SIZE;
			var pageCount = Math.min(DLG_PAGE_SIZE, _filteredDlgBtns.length - pageStart);
			lastDlgPageCount = pageCount;
			if (focusDlgIdx >= pageCount) focusDlgIdx = Math.max(0, pageCount - 1);

			// Detect custom dual dialog+control picker (e.g. classic 左慈 `huashen_cost`: pick hero -> `selectedx` -> pick skill in `event.control`!)
			hasCustomCtrlNow = false;
			if (dlgIsInteractive && ev && ev.custom && ev.custom.replace && typeof ev.custom.replace.button === 'function') {
				var anySelx = false;
				for (var hx0 = 0; hx0 < _filteredDlgBtns.length; hx0++) {
					if (_filteredDlgBtns[hx0] && _filteredDlgBtns[hx0].classList && _filteredDlgBtns[hx0].classList.contains('selectedx')) {
						anySelx = true; break;
					}
				}
				if (anySelx) {
					for (var hc0 = 0; hc0 < actionCtrls.length; hc0++) {
						var hln0 = actionCtrls[hc0].node && actionCtrls[hc0].node.link;
						if (hln0 !== 'cancel2') { hasCustomCtrlNow = true; break; }
					}
				}
			}
			if (hasCustomCtrlNow && !prevCustomCtrlReady) {
				dlgCtrlFocus = true;
				focusCtrlIdx = 0;
			} else if (!hasCustomCtrlNow && prevCustomCtrlReady) {
				dlgCtrlFocus = false;
			}
			prevCustomCtrlReady = hasCustomCtrlNow;

			var isIdentityMode = !!(lib.config && lib.config.mode === 'identity');
			var isGuozhanMode = !!(lib.config && lib.config.mode === 'guozhan');
			// ONLY show `选择身份 / 选择座位` during pre-game pick (`!(game.me && game.me.name)`), NEVER in mid-game pickers like 左慈 化身!
			var showIdSetting = isCharDlg && !isLargeFree && (isIdentityMode || isGuozhanMode) && dlgKind === 'button' && rawBtns.length <= 12 &&
				!(game.me && game.me.name);
			var isGuozhanSeatOnly = false;
			var idDomMap = Object.create(null);
			var seatDomMap = Object.create(null);
			var seatsHidden = false;
			var pCount = (game.players && game.players.length) ? game.players.length : 8;
			var showSeatRow = false;
			if (showIdSetting) {
				var contentLen = (activeDialog && activeDialog.content && activeDialog.content.childNodes) ? activeDialog.content.childNodes.length : 0;
				if (activeDialog._nnTdCacheLen !== contentLen || !activeDialog._nnTdCache) {
					activeDialog._nnTdCache = (activeDialog && activeDialog.content && typeof activeDialog.content.querySelectorAll === 'function')
						? activeDialog.content.querySelectorAll('.tdnode') : [];
					activeDialog._nnTdCacheLen = contentLen;
				}
				var tdNodes = activeDialog._nnTdCache;
				var idTdCnt = 0;
				for (var tdi = 0; tdi < tdNodes.length; tdi++) {
					var tdn = tdNodes[tdi];
					if (!tdn) continue;
					if (typeof tdn.link === 'string') { idDomMap[tdn.link] = tdn; idTdCnt++; }
					else if (typeof tdn.link === 'number') {
						seatDomMap[tdn.link + 1] = tdn;
						if (tdn.parentNode && tdn.parentNode.style && tdn.parentNode.style.display === 'none') seatsHidden = true;
					}
				}
				if (tdNodes.length === 0) showIdSetting = false;
				else {
					isGuozhanSeatOnly = (isGuozhanMode || idTdCnt === 0);
					showSeatRow = !seatsHidden && (isGuozhanSeatOnly ? pCount >= 2 : (pCount > 2 && !(game.me && game.me.identity === 'zhu')));
				}
			}
			var isTextChoiceDlg = !isCharDlg && !showIdSetting && pageCount > 0;
			if (isTextChoiceDlg) {
				for (var tci = 0; tci < pageCount; tci++) {
					var tbItem = _filteredDlgBtns[pageStart + tci];
					if (!tbItem) continue;
					var tLnk = tbItem.link;
					if ((tbItem.classList && tbItem.classList.contains('blank')) ||
					    (typeof tLnk === 'string' && lib.character && lib.character[tLnk]) ||
					    (tLnk && typeof tLnk === 'object' && ((tLnk.classList && tLnk.classList.contains('player')) || tLnk.name)) ||
					    (Array.isArray(tLnk) && typeof tLnk[2] === 'string')) {
						isTextChoiceDlg = false;
						break;
					}
				}
			}
			var isIdentity1Row = showIdSetting && pageCount <= 6;
			var isIdentity2Row = showIdSetting && pageCount > 6;
			var isTwoRowGeneric = !isLargeFree && !showIdSetting && !isTextChoiceDlg && pageCount > 6;
			var dlgW = 660;
			var txtCols = (pageCount <= 4) ? 1 : 2;
			var txtRows = isTextChoiceDlg ? Math.ceil(pageCount / txtCols) : 0;
			var dlgH = isTextChoiceDlg ? Math.min(368, 48 + txtRows * (txtCols === 1 ? 60 : 64) + 12)
				: (isLargeFree ? 332
				: (isIdentity1Row ? (isGuozhanSeatOnly ? (showSeatRow ? 256 : 210) : (showSeatRow ? 304 : 252))
				: (isIdentity2Row ? (isGuozhanSeatOnly ? (showSeatRow ? 344 : 298) : (showSeatRow ? 388 : 342))
				: (isTwoRowGeneric ? 302 : 194))));
			// Vertically center Choose-Character dialogs (including bottom control buttons `dlgH + 46`) in 544px viewport;
			// keep `chooseButtonTarget` below top opponent seats (`y>=176`) so opponents stay visible & directly tappable!
			isPreGameCenter = isCharDlg || dlgKind === 'brawl' || dlgKind === 'connect_room' || totalHandCount === 0;
			var dlgY = isBtnTargetDlg
				? Math.max(176, Math.min(204, 412 - (dlgH + 46)))
				: ((isStaticViewDlg && !isControlOverDlg)
					? Math.max(16, Math.min(118, Math.round((314 - dlgH) * 0.5)))
					: (isPreGameCenter
						? Math.max(24, Math.round((544 - (dlgH + 46)) * 0.5))
						: Math.max(20, Math.round((412 - (dlgH + 46)) * 0.5))));
			setRect(dlgOverlayObj, 150, dlgY, dlgW, dlgH);
			setVisible(dlgFilterBarObj, isLargeFree);
			setVisible(dlgSettingObj, showIdSetting);
			if (showIdSetting) {
				setPos(dlgSettingObj, 16, isIdentity2Row ? 264 : 170);
				setVisible(dlgIdRowObj, !isGuozhanSeatOnly);
				setPos(dlgSeatRowObj, 0, isGuozhanSeatOnly ? 0 : 48);
				var skRowY = isGuozhanSeatOnly ? (showSeatRow ? 50 : 6) : (showSeatRow ? 96 : 50);
				setPos(dlgSkillPrevT, 20, skRowY);
				setPos(dlgSkillTriImg, 520, skRowY);
				setPos(dlgSkillTriTxt, 542, skRowY + 1);
			}

			var cap = '';
			if (isDoubleDraft) {
				cap = (ev.promptbar && ev.promptbar.textContent) ? stripHtml(ev.promptbar.textContent) : (ev.deciding ? '选择出战顺序' : '挑选己方武将');
			} else if (isConnectRooms) {
				cap = '联机房间大厅 · 请选择房间或创建房间';
			} else if (dlgKind === 'brawl') {
				cap = '乱斗模式 · 请选择场景后点「开始乱斗」';
			}
			if (!cap && activeDialog && activeDialog.caption) cap = stripHtml(activeDialog.caption.textContent || '');
			if (!cap && activeDialog && activeDialog.content && activeDialog.content.childNodes) {
				for (var cni = 0; cni < activeDialog.content.childNodes.length; cni++) {
					var cn0 = activeDialog.content.childNodes[cni];
					if (cn0 && cn0.classList && cn0.classList.contains('caption')) {
						cap = stripHtml(cn0.textContent || '');
						if (cap) break;
					}
				}
			}
			if (!cap && ev && ev.prompt) cap = stripHtml(ev.prompt);
			if (isFreeCharDlg && (!cap || cap === '搜索' || cap.indexOf('搜索') >= 0)) {
				var flbl = '全部';
				for (var dfn = 0; dfn < DLG_GROUPS.length; dfn++) {
					if (DLG_GROUPS[dfn].id === dlgGroupFilter) { flbl = DLG_GROUPS[dfn].label; break; }
				}
				cap = '自由选将 · ' + flbl + ' (' + activeDlgCount + '名)';
			}
			if (!cap) cap = isCharDlg ? '选择角色' : '请选择';
			var selCountSuffix = '';
			var reqBtnN = 1;
			if (ev && ev.selectButton && ui.selected && Array.isArray(ui.selected.buttons)) {
				reqBtnN = Array.isArray(ev.selectButton) ? ev.selectButton[0] : (typeof ev.selectButton === 'number' ? ev.selectButton : 1);
				if (reqBtnN > 1) selCountSuffix = ' [' + ui.selected.buttons.length + '/' + reqBtnN + ']';
			} else if (isDoubleDraft && ev.deciding && Array.isArray(ev.friendlist) && ev.config) {
				selCountSuffix = ' [' + ev.friendlist.length + '/' + (ev.config.num || 3) + ']';
			}
			var anyDlgSelectable = false;
			if (dlgIsInteractive && dlgKind === 'button') {
				for (var asb = 0; asb < _filteredDlgBtns.length; asb++) {
					var sbNode = _filteredDlgBtns[asb];
					if (sbNode && sbNode.classList && sbNode.classList.contains('selectable')) { anyDlgSelectable = true; break; }
				}
			}
			var selBtnsArr = (ui.selected && Array.isArray(ui.selected.buttons)) ? ui.selected.buttons : [];
			var firstSelPairs = (selBtnsArr.length === 1 && selBtnsArr[0] && Array.isArray(selBtnsArr[0].perfectPairs)) ? selBtnsArr[0].perfectPairs : null;
			if (isGuozhanMode && isCharDlg && reqBtnN === 2 && selBtnsArr.length === 1 && !isLargeFree) {
				selCountSuffix += ' · 请选同势力副将';
			} else if (isBtnTargetDlg && selBtnsArr.length > 0) {
				selCountSuffix += ' · 请选择目标';
			}
			setText(dlgTitleT, cap.slice(0, 20) + selCountSuffix + (totalPages > 1 ? (' (' + (dlgPage + 1) + '/' + totalPages + ')') : ''));
			setVisible(dlgPrevObj, totalPages > 1);
			setVisible(dlgNextObj, totalPages > 1);
			if (totalPages > 1) {
				setText(dlgPrevT, '上页', dlgPage > 0 ? 0xffffedc8 : 0xff7c7260);
				setText(dlgNextT, '下页', dlgPage + 1 < totalPages ? 0xffffedc8 : 0xff7c7260);
			}

			if (isLargeFree) {
				for (var df = 0; df < dlgFilterBtns.length; df++) {
					var fObj = dlgFilterBtns[df];
					var onF = (fObj.grp.id === dlgGroupFilter);
					setBoxColors(fObj, onF ? fObj.grp.bg : 0xaa1c1814, onF ? 0xffffe078 : 0x887c7058, onF ? 2 : 1);
				}
			}

			var cols = isTextChoiceDlg ? txtCols
				: (isLargeFree ? 6
				: ((isIdentity2Row || isTwoRowGeneric) ? Math.min(6, Math.max(4, Math.ceil(pageCount / 2)))
				: Math.min(6, Math.max(1, pageCount))));
			lastDlgCols = cols;
			var cardW = isTextChoiceDlg ? (txtCols === 1 ? 596 : 294)
				: (isLargeFree ? 90 : ((isIdentity2Row || isTwoRowGeneric) ? 86 : 92));
			var cardH = isTextChoiceDlg ? (txtCols === 1 ? 50 : 54)
				: (isLargeFree ? 120 : (isIdentity2Row ? 108 : (isTwoRowGeneric ? 116 : 122)));
			var gapX = isTextChoiceDlg ? 14 : (isLargeFree ? 12 : ((isIdentity2Row || isTwoRowGeneric) ? 14 : 10));
			var gapY = isTextChoiceDlg ? 10 : (isIdentity2Row ? 6 : (isTwoRowGeneric ? 8 : 10));
			var rowW = cols * cardW + (cols - 1) * gapX;
			var rowX0 = Math.floor((dlgW - rowW) * 0.5);
			var startY = isTextChoiceDlg ? 46 : (isLargeFree ? 62 : (isIdentity2Row ? 36 : (isTwoRowGeneric ? 38 : 42)));
			var selCharPreview = '';

			for (var di2 = 0; di2 < DLG_PAGE_SIZE; di2++) {
				var db = dlgBtnPool[di2];
				var bItem = di2 < pageCount ? _filteredDlgBtns[pageStart + di2] : null;
				if (!bItem) { setVisible(db, false); db.btnNode = null; db.btnKind = ''; continue; }
				setVisible(db, true);
				db.btnNode = bItem;
				db.btnKind = dlgKind;
				var cIdx = di2 % cols, rIdx = (di2 / cols) | 0;
				setRect(db, rowX0 + cIdx * (cardW + gapX), startY + rIdx * (cardH + gapY), cardW, cardH);
				setRect(db.glow, -8, -7, cardW + 16, cardH + 14);
				setRect(db.frameImg, 0, 0, cardW, cardH);
				setRect(db.portImg, Math.round(cardW * 0.18), 2, Math.round(cardW * 0.80), cardH - 4);
				setRect(db.cardImg, 0, 0, cardW, cardH);
				setRect(db.dimObj, 0, 0, cardW, cardH);
				setPos(db.rarImg, 18, cardH - 30);
				setPos(db.selObj, 20, cardH - 26);
				setPos(db.hpIco, cardW - 28, cardH - 20);
				setPos(db.hpT, cardW - 14, cardH - 20);
				setPos(db.zoneBadge, cardW - 42, 4);

				var isBSelected = !!(bItem.classList && (bItem.classList.contains('selected') || bItem.classList.contains('selectedx') || bItem.classList.contains('active'))) ||
					(dlgKind === 'double_avatar' && ev.deciding && Array.isArray(ev.friendlist) && ev.friendlist.indexOf(bItem) >= 0);
				var isBSelectable = !!(bItem.classList && bItem.classList.contains('selectable'));
				var isBFoc = dlgIsInteractive && !dlgCtrlFocus && !dlgTargetPickFocus && (di2 === focusDlgIdx);
				var isTafangCost = (bItem.count !== undefined && bItem.count !== null);
				// In upstream Noname (including Guozhan 2-hero selection!), incompatible options lack `.selectable` (not necessarily `.unselectable`)!
				var isUnsel = !isBSelected && (
					!!(bItem.classList && bItem.classList.contains('unselectable')) ||
					(dlgIsInteractive && dlgKind === 'button' && anyDlgSelectable && !isBSelectable)
				);
				if (isTextChoiceDlg) {
					setVisible(db.glow, false);
					setVisible(db.selObj, false);
					setVisible(db.dimObj, false);
					setBoxColors(db, (isBSelected || isBFoc) ? 0xf23e2d18 : (isUnsel ? 0xcc181310 : 0xee241d17), isBSelected ? 0xfff8d868 : (isBFoc ? 0xffe4b858 : 0x88b49658), (isBSelected || isBFoc) ? 2 : 1);
					setVisible(db.txtDot, true);
					setPos(db.txtDot, 16, Math.round((cardH - 10) * 0.5));
					setBoxColors(db.txtDot, (isBSelected || isBFoc) ? 0xffffe278 : 0xaa9c8254);
				} else {
					setBoxColors(db, 0x01000000, 0x00000000, 0);
					setVisible(db.txtDot, false);
					setRect(db.plainT, 6, 36, Math.max(60, cardW - 12), 48);
					setVisible(db.glow, isBSelected || isBFoc);
					setVisible(db.selObj, isBSelected);
					setVisible(db.dimObj, isUnsel);
					if (isBSelected && db.selObj.t) {
						var selIdxPos = selBtnsArr.indexOf(bItem);
						var selLbl = (isCharDlg && reqBtnN === 2 && selIdxPos === 0) ? '主将'
							: ((isCharDlg && reqBtnN === 2 && selIdxPos === 1) ? '副将' : '已选');
						setText(db.selObj.t, selLbl);
					}
				}
				var isPerfectMatch = !isTafangCost && !isUnsel && isCharDlg && (
					(firstSelPairs && firstSelPairs.indexOf(bItem) >= 0) ||
					(!firstSelPairs && bItem.classList && bItem.classList.contains('glow2'))
				);
				if (isTafangCost) {
					setVisible(db.zoneBadge, true);
					setText(db.zoneBadge.t, '耗' + bItem.count, isUnsel ? 0xffff8878 : 0xffffe890);
				} else if (isPerfectMatch) {
					setVisible(db.zoneBadge, true);
					setText(db.zoneBadge.t, '珠联', 0xffffe26a);
				} else {
					setVisible(db.zoneBadge, false);
				}

				var isBlankDlgBtn = !!(bItem.classList && bItem.classList.contains('blank'));
				var lnk2 = bItem.link;
				if (isBlankDlgBtn) {
					var bCb = getCardbackTex();
					setVisible(db.portImg, false); setVisible(db.frameImg, false);
					setVisible(db.rarImg, false); setVisible(db.hpIco, false);
					setImageKey(db.cardImg, bCb.key, bCb.tex);
					setText(db.cardNum, ''); setText(db.cardSuit, '');
					setText(db.nameV, ''); setText(db.hpT, ''); setText(db.plainT, '');
				} else if (typeof lnk2 === 'string' && lib.character && lib.character[lnk2]) {
					if (isBSelected || (!selCharPreview && isBFoc)) selCharPreview = lnk2;
					var cDef = lib.character[lnk2];
					var cGrp = (cDef && (cDef.group || cDef[1])) || 'qun';
					var cHp = (cDef && (cDef.hp || cDef[2])) || 4;
					var cRar = raritySpriteForChar(lnk2, lib);
					var dpTex = loadCharPortrait(lnk2, 0, true);
					var dpPending = (dpTex === -2);
					var dpReady = (dpTex >= 0);
					setVisible(db.cardImg, false);
					if (dpPending) setImageKey(db.portImg, 'dp_pend:' + lnk2, getCardbackTex().tex);
					else setImageKey(db.portImg, 'dp:' + _skinVersion + ':' + lnk2, dpTex);
					setImageKey(db.frameImg, 'df:' + cGrp, campSpriteForGroup(cGrp));
					setImageKey(db.rarImg, 'dr:' + cRar.key, (dpReady || dpPending) ? cRar.tex : -1);
					var dHpi = getHpTex(cHp, false);
					setImageKey(db.hpIco, dHpi.key, (dpReady || dpPending) ? dHpi.tex : -1);
					setText(db.hpT, (dpReady || dpPending) ? String(cHp) : '');
					var trNm = translateChar(lnk2, get, lib);
					setText(db.nameV, toVerticalChars(trNm, 4));
					setText(db.cardNum, ''); setText(db.cardSuit, '');
					// For Tafang defense mechs without portrait textures, show crisp centered mech name + skill name!
					if (dpTex === -1) {
						var skArr = (cDef && (cDef.skills || cDef[3])) || [];
						var skLbl = skArr[0] ? ((get && get.translation) ? get.translation(skArr[0]) : '') : '';
						setText(db.plainT, trNm.slice(0, 5) + (skLbl ? ('\n[' + skLbl.slice(0, 4) + ']') : ''), isUnsel ? 0xff8a8274 : 0xfffff0c8);
					} else {
						setText(db.plainT, '');
					}
				} else if (lnk2 && typeof lnk2 === 'object' && lnk2.classList && lnk2.classList.contains('player')) {
					// Upstream `buttonPresets.player`: render player portrait + camp frame + HP (respecting Guozhan unseen!)
					var plDead = !!(lnk2.isDead && lnk2.isDead());
					var plHid = !!(lnk2 !== game.me && !plDead && typeof lnk2.isUnseen === 'function' && lnk2.isUnseen(0));
					var plId = (!plHid && (lnk2.name1 || lnk2.name) && (lnk2.name1 || lnk2.name) !== 'unknown') ? (lnk2.name1 || lnk2.name) : '';
					var plGrp = plHid ? 'unknown' : ((lnk2.group && lnk2.group !== 'unknown') ? lnk2.group : 'qun');
					var plTex = plId ? loadCharPortrait(plId, 0, true) : getCardbackTex().tex;
					setVisible(db.cardImg, false); setVisible(db.rarImg, false);
					if (plTex === -2) setImageKey(db.portImg, 'dp_pend:' + plId, getCardbackTex().tex);
					else setImageKey(db.portImg, plId ? ('dp:' + _skinVersion + ':' + plId) : 'dp:cb', plTex);
					setImageKey(db.frameImg, 'df:' + plGrp, plHid ? AT('camp_empty') : campSpriteForGroup(plGrp));
					var plHp = lnk2.hp | 0;
					var pHpi = getHpTex(plHp, false);
					setImageKey(db.hpIco, pHpi.key, pHpi.tex);
					setText(db.hpT, String(plHp));
					setText(db.nameV, toVerticalChars(plId ? translateChar(plId, get, lib) : '暗置', 4));
					setText(db.cardNum, ''); setText(db.cardSuit, ''); setText(db.plainT, '');
				} else if (lnk2 && typeof lnk2 === 'object' && lnk2.name) {
					var bca = loadCardArt(lnk2);
					setVisible(db.portImg, false); setVisible(db.frameImg, false);
					setVisible(db.rarImg, false); setVisible(db.hpIco, false);
					setImageKey(db.cardImg, bca.key, bca.tex);
					setText(db.cardNum, cardNumStr(lnk2.number), suitColor(lnk2.suit));
					setText(db.cardSuit, suitSymbol(lnk2.suit), suitColor(lnk2.suit));
					setText(db.nameV, ''); setText(db.hpT, '');
					setText(db.plainT, bca.isTenYear ? '' : ((get && get.translation) ? get.translation(lnk2.name) : lnk2.name).slice(0, 6), 0xff2b1e14);
				} else if (Array.isArray(lnk2) && typeof lnk2[2] === 'string') {
					if (lnk2[2].indexOf('group_') === 0) {
						var gTex = loadVfsTex('image/card/' + lnk2[2] + '.png', 0);
						if (gTex < 0) gTex = loadVfsTex('image/card/' + lnk2[2] + '.jpg', 0);
						setVisible(db.portImg, false); setVisible(db.frameImg, false);
						setVisible(db.rarImg, false); setVisible(db.hpIco, false);
						setImageKey(db.cardImg, 'grp:' + lnk2[2], gTex);
						setText(db.plainT, gTex >= 0 ? '' : get.translation(lnk2[2]), 0xffffffff);
						setText(db.nameV, ''); setText(db.hpT, ''); setText(db.cardNum, ''); setText(db.cardSuit, '');
					} else {
						// Upstream `vcard` button array: `[suit, number, name, nature]` (e.g. `奇策`/`蛊惑`/`离间`)
						var vCardObj = { suit: lnk2[0], number: lnk2[1], name: lnk2[2], nature: lnk2[3] };
						var vca = loadCardArt(vCardObj);
						setVisible(db.portImg, false); setVisible(db.frameImg, false);
						setVisible(db.rarImg, false); setVisible(db.hpIco, false);
						setImageKey(db.cardImg, vca.key, vca.tex);
						setText(db.cardNum, cardNumStr(vCardObj.number), suitColor(vCardObj.suit));
						setText(db.cardSuit, suitSymbol(vCardObj.suit), suitColor(vCardObj.suit));
						setText(db.nameV, ''); setText(db.hpT, '');
						setText(db.plainT, vca.isTenYear ? '' : ((get && get.translation) ? get.translation(lnk2[2]) : lnk2[2]).slice(0, 6), 0xff2b1e14);
					}
				} else {
					setVisible(db.portImg, false); setVisible(db.frameImg, false);
					setVisible(db.cardImg, false); setVisible(db.rarImg, false); setVisible(db.hpIco, false);
					var txt2 = stripHtml(bItem.innerHTML || bItem.textContent || (Array.isArray(lnk2) ? get.translation(lnk2[2]) : String(lnk2 || '')));
					if (bItem.classList && bItem.classList.contains('deckitem') && bItem.name) {
						var careerId = bItem.name.indexOf('random:') === 0 ? bItem.name.slice(7) : bItem.name;
						txt2 = (bItem.name.indexOf('random:') === 0 ? '随机 · ' : '') + ((get && get.translation) ? get.translation(careerId) : careerId);
					}
					if (isTextChoiceDlg) {
						var maxCharsL = (txtCols === 1) ? 32 : 15;
						var wLines = wrapCjkLines(txt2, maxCharsL, 2);
						var txtY = (wLines.length <= 1) ? Math.round((cardH - 18) * 0.5) : Math.round((cardH - 36) * 0.5);
						setRect(db.plainT, 34, txtY, cardW - 48, wLines.length <= 1 ? 20 : 38);
						setText(db.plainT, wLines.join('\n'), (isBSelected || isBFoc) ? 0xfffff6d0 : 0xfff0e4cc);
					} else {
						setText(db.plainT, wrapCjkLines(txt2, 6, 3).join('\n'), isBSelected ? 0xfffff0a0 : 0xffffffff);
					}
					setText(db.nameV, ''); setText(db.hpT, ''); setText(db.cardNum, ''); setText(db.cardSuit, '');
				}
			}

			if (showIdSetting) {
				if (!isGuozhanSeatOnly) {
					for (var idb2 = 0; idb2 < dlgIdBtns.length; idb2++) {
						var idObj = dlgIdBtns[idb2];
						idObj.domNode = idDomMap[idObj.opt.id] || null;
						var onId = idObj.domNode
							? !!(idObj.domNode.classList && idObj.domNode.classList.contains('bluebg'))
							: !!(game.me && idObj.opt.id === game.me.identity);
						setBoxColors(idObj, onId ? 0xf048341c : 0xcc261e17, onId ? 0xffeec464 : 0x88b49658, 1);
						setText(idObj.t, idObj.opt.label, onId ? 0xfffff6d8 : 0xffdfd2bc);
					}
				}
				setVisible(dlgSeatRowObj, showSeatRow);
				if (showSeatRow) {
					var curSeat = (game.zhu && game.me && get && typeof get.distance === 'function')
						? (get.distance(game.zhu, game.me, 'absolute') + 1)
						: ((game.me && game.me.seatNum) ? game.me.seatNum : 2);
					var seatStartPos = isGuozhanSeatOnly ? 1 : 2;
					var seatVisCnt = Math.max(0, Math.min(8, pCount - (seatStartPos - 1)));
					var seatX0 = Math.floor((628 - (seatVisCnt * 50 + Math.max(0, seatVisCnt - 1) * 8)) * 0.5);
					var seatSlot = 0;
					for (var sb3 = 0; sb3 < dlgSeatBtns.length; sb3++) {
						var sObj2 = dlgSeatBtns[sb3];
						var avail = (sObj2.pos >= seatStartPos && sObj2.pos <= pCount);
						setVisible(sObj2, avail);
						sObj2.domNode = seatDomMap[sObj2.pos] || null;
						if (avail) {
							setPos(sObj2, seatX0 + seatSlot * 58, 20);
							seatSlot++;
							var onS = sObj2.domNode
								? !!(sObj2.domNode.classList && sObj2.domNode.classList.contains('bluebg'))
								: (!isGuozhanSeatOnly && sObj2.pos === curSeat);
							setBoxColors(sObj2, onS ? 0xf048341c : 0xcc261e17, onS ? 0xffeec464 : 0x88b49658, 1);
							setText(sObj2.t, SEAT_CN[sb3], onS ? 0xfffff6d8 : 0xffdfd2bc);
						}
					}
				}
				if (selCharPreview) {
					var cd2 = lib.character[selCharPreview];
					var sks = (cd2 && (cd2.skills || cd2[3])) || [];
					var skNames = sks.filter(function (k) { return lib.translate && lib.translate[k]; }).slice(0, 3).map(function (k) { return get.translation(k); }).join(' · ');
					setText(dlgSkillPrevT, '【' + translateChar(selCharPreview, get, lib) + '】' + (skNames || '按 △ 查看详细技能'));
				} else {
					setText(dlgSkillPrevT, '点击或方向键选择武将');
				}
			}
			for (var d0 = 0; d0 < 5; d0++) setVisible(discardPool[d0], false);
		} else {
			dlgFilterActive = false;
			setVisible(dlgFilterBarObj, false);
			setVisible(dlgSettingObj, false);
			for (var b0 = 0; b0 < DLG_PAGE_SIZE; b0++) setVisible(dlgBtnPool[b0], false);

			// Center arena resolving (`ui.ordering`) or discard cards (`76x106` Ten-Year ink-wash cards with smooth cubic flight & ghost fade!)
			var ordNodes = (ui.ordering && ui.ordering.childNodes) ? ui.ordering.childNodes : [];
			var dNodes = (ui.discardPile && ui.discardPile.childNodes) ? ui.discardPile.childNodes : [];
			var srcArena = ordNodes.length > 0 ? ordNodes : dNodes;
			var isLiveOrd = ordNodes.length > 0;
			_orderingCount = ordNodes.length;
			var useLeftPlayDock = !!(stoneBoardActive || chessBoardActive);
			var maxArenaCap = useLeftPlayDock ? 2 : 5;
			var dStart = Math.max(0, srcArena.length - maxArenaCap);
			var dVis = (!isGuanxing && !isZonePick && !brawlLobbyActive) ? Math.min(maxArenaCap, srcArena.length) : 0;
			var curArenaList = [];
			for (var ci5 = 0; ci5 < dVis; ci5++) {
				var ac5 = srcArena[dStart + ci5];
				if (ac5 && ac5.name) curArenaList.push(ac5);
			}
			// Spawn smooth 260ms ghost fade-out cards for any resolving card that just left the center arena!
			if (prevArenaCards.length > 0 && !hideCombatFx) {
				for (var pa = 0; pa < prevArenaCards.length; pa++) {
					var prevEnt = prevArenaCards[pa];
					if (prevEnt && prevEnt.card && curArenaList.indexOf(prevEnt.card) < 0 && prevEnt.tex >= 0) {
						if (ghostTableList.length >= 6) ghostTableList.shift();
						ghostTableList.push({ tex: prevEnt.tex, x: prevEnt.x, y: prevEnt.y, w: 76, h: 106, startMs: nowMs, dur: 260 });
					}
				}
			}
			var nextPrevArena = [];
			var dBaseX = Math.floor(480 - (dVis * 76 + Math.max(0, dVis - 1) * 8) * 0.5);
			_tableAnimActive = false;
			for (var di3 = 0; di3 < 5; di3++) {
				var dcObj = discardPool[di3];
				var ac = di3 < dVis ? srcArena[dStart + di3] : null;
				if (!ac || !ac.name) { setVisible(dcObj, false); dcObj._cardRef = null; continue; }
				var targetDx, targetDy;
				if (useLeftPlayDock) {
					// Plan A Left Dedicated「出牌结算区」Dock (`x=14..162, y=68..344`): 100% unobstructed in Stone, Chess & Tafang!
					if (dVis === 1) {
						targetDx = 50; targetDy = 158;
					} else {
						targetDx = di3 === 0 ? 34 : 64;
						targetDy = di3 === 0 ? 100 : 212;
					}
				} else {
					targetDx = dBaseX + di3 * 84;
					targetDy = promptBarObj._vis ? 208 : (skillBannerObj._vis ? 252 : 230);
				}
				dcObj._tx = targetDx; dcObj._ty = targetDy;
				var drawDx = targetDx, drawDy = targetDy;
				var meta = cardPlayMeta ? cardPlayMeta.get(ac) : null;
				if (tableAnimMap) {
					var tSt = tableAnimMap.get(ac);
					if (!tSt) {
						var srcX = (meta && isFinite(meta.x)) ? (meta.x - 38) : (targetDx);
						var srcY = (meta && isFinite(meta.y)) ? (meta.y - 53) : 148;
						var fresh = !!(meta && (nowMs - meta.ts) < 900);
						if (fresh) flySpawnTotal++;
						tSt = { sx: srcX, sy: srcY, curX: fresh ? srcX : targetDx, curY: fresh ? srcY : targetDy, startMs: fresh ? nowMs : (nowMs - 400), dur: 240 };
						tableAnimMap.set(ac, tSt);
					}
					var tel = nowMs - tSt.startMs;
					if (tel >= 0 && tel < tSt.dur) {
						var tt = tel / tSt.dur;
						var te = 1.0 - (1.0 - tt) * (1.0 - tt) * (1.0 - tt);
						tSt.curX = tSt.sx + (targetDx - tSt.sx) * te;
						tSt.curY = tSt.sy + (targetDy - tSt.sy) * te - Math.sin(te * 3.14159265) * 22.0;
						_tableAnimActive = true;
					} else {
						var dxR = targetDx - tSt.curX, dyR = targetDy - tSt.curY;
						tSt.curX = Math.abs(dxR) < 0.6 ? targetDx : (tSt.curX + dxR * 0.28);
						tSt.curY = Math.abs(dyR) < 0.6 ? targetDy : (tSt.curY + dyR * 0.28);
						if (Math.abs(targetDx - tSt.curX) >= 0.6 || Math.abs(targetDy - tSt.curY) >= 0.6) _tableAnimActive = true;
					}
					drawDx = Math.round(tSt.curX);
					drawDy = Math.round(tSt.curY);
				}
				setVisible(dcObj, true);
				dcObj._cardRef = ac;
				setPos(dcObj, drawDx, drawDy);
				var aca = loadCardArt(ac);
				setImageKey(dcObj.artImg, aca.key, aca.tex);
				setVisible(dcObj.glow, isLiveOrd);
				setText(dcObj.numT, cardNumStr(ac.number), suitColor(ac.suit));
				setText(dcObj.suitT, suitSymbol(ac.suit), suitColor(ac.suit));
				setText(dcObj.nameT, aca.isTenYear ? '' : toVerticalChars(get.translation(ac.name), 4));
				if (isLiveOrd && meta && meta.label) {
					setVisible(dcObj.provObj, true);
					setText(dcObj.provObj.t, meta.label);
				} else {
					setVisible(dcObj.provObj, false);
				}
				nextPrevArena.push({ card: ac, tex: aca.tex, x: drawDx, y: drawDy });
			}
			prevArenaCards = nextPrevArena;
		}

		// Prompt Bar + Countdown Bar + Ornate Action Controls (`确定` / `结束` / `更换` / `自由选将` / `choiceList`)
		var promptStr = '';
		if (ev && ev.prompt) promptStr = stripHtml(ev.prompt);
		if (ev && ev.prompt2) {
			var p2 = stripHtml(ev.prompt2);
			if (p2) promptStr = promptStr ? (promptStr + ' · ' + p2) : p2;
		}
		if (!promptStr && ev && ev.skillDialog && typeof ev.skillDialog === 'string') promptStr = stripHtml(ev.skillDialog);
		if (!promptStr && activeDialog && activeDialog.content && !hasDlgBtns) {
			promptStr = stripHtml(activeDialog.content.textContent || '').replace(/\s+/g, ' ').trim();
		}
		if (ev && Array.isArray(ev.choiceList) && ev.choiceList.length > 0) {
			var clParts = [];
			for (var clj = 0; clj < Math.min(3, ev.choiceList.length); clj++) {
				clParts.push((clj + 1) + '.' + stripHtml(ev.choiceList[clj]).slice(0, 14));
			}
			var clJoined = clParts.join(' ');
			promptStr = promptStr ? (promptStr.slice(0, 14) + '：' + clJoined) : clJoined;
		}
		if (!promptStr && ev && ev.type === 'phase' && !ev.skill && ev.player === game.me) promptStr = '请选择要使用的牌';
		var showPromptBar = (!hasDlgBtns || (isStaticViewDlg && !isControlOverDlg)) && !isGuanxing && !isZonePick && !mainMenuOpen && !brawlLobbyActive && !!promptStr && _status.paused;
		setVisible(promptBarObj, showPromptBar);
		timerBarVisible = showPromptBar;
		if (showPromptBar) {
			setText(topPromptTxt, promptStr.slice(0, 40));
		}

		// Build visible bottom action controls (confirm ok/cancel + cheat/cheat2/chooseControl + phaseUse endButton fallback)
		var btnSpecs = [];
		if (!isGuanxing && !isZonePick && !mainMenuOpen && !brawlLobbyActive) {
			var seenCtrlNodes = [];
			if (ui.confirm && ui.confirm.childNodes &&
				!(ui.confirm.classList && (ui.confirm.classList.contains('hidden') || ui.confirm.classList.contains('removing'))) &&
				!(ui.confirm.style && ui.confirm.style.display === 'none')) {
				var confirmParentDisabled = !!(ui.confirm.classList && ui.confirm.classList.contains('disabled'));
				for (var cfi = 0; cfi < ui.confirm.childNodes.length; cfi++) {
					var cf = ui.confirm.childNodes[cfi];
					if (!cf || (cf.classList && (cf.classList.contains('hidden') || cf.classList.contains('removing')))) continue;
					var cl = stripHtml(cf.textContent || (cf.link === 'ok' ? '确定' : '取消'));
					if (cf.link === 'cancel' && ev && ev.type === 'phase' && !ev.skill) cl = '结束';
					btnSpecs.push({
						node: cf, label: cl, kind: cf.link === 'ok' ? 'ok' : 'cancel',
						disabled: confirmParentDisabled || !!(cf.classList && cf.classList.contains('disabled'))
					});
					seenCtrlNodes.push(cf);
				}
			}
			for (var aci = 0; aci < actionCtrls.length && btnSpecs.length < MAX_CONTROLS; aci++) {
				if (seenCtrlNodes.indexOf(actionCtrls[aci].node) >= 0) continue;
				var acParentDis = !!(actionCtrls[aci].node.parentNode && actionCtrls[aci].node.parentNode.classList && actionCtrls[aci].node.parentNode.classList.contains('disabled'));
				btnSpecs.push({
					node: actionCtrls[aci].node, label: actionCtrls[aci].label.slice(0, 6), kind: actionCtrls[aci].kind || 'ctrl',
					disabled: acParentDis || !!(actionCtrls[aci].node.classList && actionCtrls[aci].node.classList.contains('disabled'))
				});
				seenCtrlNodes.push(actionCtrls[aci].node);
			}
			// Safety net: guarantee `结束回合` (`ev.endButton`) stays clickable if active in `phaseUse` even if temporarily unlisted in `ui.controls`
			if (ev && ev.endButton && ev.type === 'phase' && _status.paused && btnSpecs.length < MAX_CONTROLS) {
				var ebNode = (ev.endButton.childNodes && ev.endButton.childNodes.length > 0) ? ev.endButton.childNodes[0] : ev.endButton;
				if (ebNode && seenCtrlNodes.indexOf(ebNode) < 0 && !(ev.endButton.classList && ev.endButton.classList.contains('removing'))) {
					btnSpecs.push({ node: ebNode, label: '结束回合', kind: 'ctrl', disabled: false });
				}
			}
		} else {
			dlgCtrlFocus = false;
			prevCustomCtrlReady = false;
			hasCustomCtrlNow = false;
		}
		var ctrlY = (hasDlgBtns && (!isStaticViewDlg || isControlOverDlg)) ? (dlgOverlayObj._y + dlgOverlayObj._h + 8) : 360;
		if (ctrlY > 472) ctrlY = 472;
		var ctrlGap = btnSpecs.length >= 5 ? 8 : 14;
		var totalCW = 0;
		var cWidths = [];
		for (var bw = 0; bw < btnSpecs.length; bw++) {
			var w0 = btnSpecs[bw].kind === 'ok' ? 124 : 98;
			cWidths.push(w0);
			totalCW += w0 + (bw > 0 ? ctrlGap : 0);
		}
		// Clamp controls cleanly inside [212..868] (`maxTotalW = 656`) so they NEVER overlap meSkillPool (x=136..204) or sortHandBtn (x=886)!
		var maxTotalW = 656;
		if (totalCW > maxTotalW && btnSpecs.length > 0) {
			var scale = (maxTotalW - (btnSpecs.length - 1) * ctrlGap) / Math.max(1, totalCW - (btnSpecs.length - 1) * ctrlGap);
			totalCW = 0;
			for (var bw2 = 0; bw2 < btnSpecs.length; bw2++) {
				cWidths[bw2] = Math.max(76, Math.floor(cWidths[bw2] * scale));
				totalCW += cWidths[bw2] + (bw2 > 0 ? ctrlGap : 0);
			}
		}
		var centerX = 480;
		var cx = Math.max(212, Math.min(868 - totalCW, Math.floor(centerX - totalCW * 0.5)));
		if (focusCtrlIdx >= btnSpecs.length) focusCtrlIdx = Math.max(0, btnSpecs.length - 1);
		for (var cs = 0; cs < MAX_CONTROLS; cs++) {
			var co = ctrlPool[cs];
			if (cs < btnSpecs.length) {
				var sp = btnSpecs[cs];
				var w1 = cWidths[cs], h1 = sp.kind === 'ok' ? 38 : 36;
				setVisible(co, true);
				setRect(co, cx, ctrlY, w1, h1);
				setRect(co.img, 0, 0, w1, h1);
				setRect(co.t, 0, sp.kind === 'ok' ? 8 : 7, w1, 22);
				co.node = sp.node; co.kind = sp.kind; co.label = sp.label; co.disabled = !!sp.disabled;
				var isPrimaryCtrl = (sp.kind === 'ok' || sp.label === '完成' || sp.label === '开始乱斗' || sp.label === '创建房间');
				var isActiveTab = !!(sp.node && sp.node.classList && sp.node.classList.contains('thundertext'));
				var isCtrlFoc = ((battleZone === 4 || (dlgIsInteractive && dlgCtrlFocus)) && cs === focusCtrlIdx);
				var texKey = isPrimaryCtrl ? (sp.disabled ? 'btn_primary_disabled' : 'btn_primary') : 'btn_bg';
				setImageKey(co.img, texKey, AT(texKey));
				setBoxColors(co, undefined, isCtrlFoc ? 0xff58e0ff : 0x00000000, isCtrlFoc ? 2 : 0);
				setText(co.t, sp.label, sp.disabled ? 0xffc0c0c4 : (isCtrlFoc || isActiveTab ? 0xffffe880 : 0xfffaf2de));
				cx += w1 + ctrlGap;
			} else {
				setVisible(co, false);
				co.node = null;
				co.disabled = false;
			}
		}

		// Apply 60 Hz seat recoil shakes + Live Perf HUD
		tickFastAnims(nowMs);
		updatePerfHud(nowMs);
	}

	// ============================================================================
	// 13. Dual-Mode Input Handler (PS Vita Hardware Buttons + Front Touch + Gestures)
	// ============================================================================
	var touchStartX = 0, touchStartY = 0, touchStartMs = 0, touchStartHit = 0;
	var touchDragged = false, touchLastDragX = 0, touchLongTriggered = false, touchLongCardUndo = null;

	function activateChessCell(cHit, nn) {
		if (!cHit) return;
		if (cHit.placeNode) {
			dispatchDomClick(cHit.placeNode, nn);
		} else if (cHit.moveNode) {
			if (nn && nn.ui && nn.ui.click && typeof nn.ui.click.playergrid === 'function') nn.ui.click.playergrid.call(cHit.moveNode);
			else dispatchDomClick(cHit.moveNode, nn);
		} else if (cHit.player && cHit.player.classList && (cHit.player.classList.contains('selectable') || cHit.player.classList.contains('selected'))) {
			g.__nnClick.target(cHit.player);
		} else if (cHit.obsNode) {
			if (nn && nn.ui && nn.ui.click && typeof nn.ui.click.obstacle === 'function') nn.ui.click.obstacle.call(cHit.obsNode);
			else dispatchDomClick(cHit.obsNode, nn);
		} else if (cHit.player) {
			openInspectorForPlayer(cHit.player, nn && nn.game);
		}
	}

	function handleInput() {
		var buf = __nn.input_buf;
		var pressed   = buf[1] | 0;
		var touchDown = buf[3] | 0;
		var touchPressed  = buf[4] | 0;
		var touchReleased = buf[5] | 0;
		var lsPressed = buf[9] | 0;
		// Idle fast-path: skip full input routing when zero buttons/touch active (preserve smooth cover inertia!)
		if (pressed === 0 && lsPressed === 0 && !touchDown && !touchPressed && !touchReleased) {
			if (mainMenuOpen && !menuOpen) {
				mmDragActive = false;
				if (Math.abs(mmScrollVel) > 0.3) {
					mmScrollX += mmScrollVel;
					mmScrollVel *= 0.86;
					if (mmScrollX < 0) { mmScrollX = 0; mmScrollVel = 0; }
					if (mmScrollX > MM_MAX_SCROLL) { mmScrollX = MM_MAX_SCROLL; mmScrollVel = 0; }
					mmScrollTarget = mmScrollX;
				} else {
					var sdiff0 = mmScrollTarget - mmScrollX;
					if (Math.abs(sdiff0) > 0.5) mmScrollX += sdiff0 * 0.24;
					else mmScrollX = mmScrollTarget;
				}
				if (Math.round(mmScrollX) !== mmLastDrawnScroll) updateMainMenuStripPositions();
			}
			return;
		}
		var nn = g.__noname;
		_inputWarmFrames = 4;
		_hudDirty = true;
		resetClickFlags(nn);
		var tx = buf[6] | 0;
		var ty = buf[7] | 0;

		var cross     = (pressed & (1 << 0));
		var circle    = (pressed & (1 << 1));
		var square    = (pressed & (1 << 2));
		var triangle  = (pressed & (1 << 3));
		var up        = (pressed & (1 << 4)) || (lsPressed & (1 << 4));
		var down      = (pressed & (1 << 5)) || (lsPressed & (1 << 5));
		var left      = (pressed & (1 << 6)) || (lsPressed & (1 << 6));
		var right     = (pressed & (1 << 7)) || (lsPressed & (1 << 7));
		var lBtn      = (pressed & (1 << 8));
		var rBtn      = (pressed & (1 << 9));
		var startBtn  = (pressed & (1 << 10));
		var selectBtn = (pressed & (1 << 11));

		// 1. Full-Height Mode-Cover Main Menu Input (1:1 smooth centered carousel + touch drag + inertia from backup `nn_ui_shousha.c`!)
		if (mainMenuOpen && !menuOpen) {
			if (left) {
				mainMenuFocus = (mainMenuFocus + ALL_MODES.length - 1) % ALL_MODES.length;
				splashScrollToFocus(mainMenuFocus, false);
				refreshMainMenu();
			} else if (right) {
				mainMenuFocus = (mainMenuFocus + 1) % ALL_MODES.length;
				splashScrollToFocus(mainMenuFocus, false);
				refreshMainMenu();
			}
			if (up)   { cycleSubModeFor(ALL_MODES[mainMenuFocus].id, -1); mainMenuSubDirty = true; refreshMainMenu(); return; }
			if (down) { cycleSubModeFor(ALL_MODES[mainMenuFocus].id,  1); mainMenuSubDirty = true; refreshMainMenu(); return; }
			if (lBtn) { mmScrollTarget = Math.max(0, mmScrollTarget - 240); mmScrollVel = 0; }
			if (rBtn) { mmScrollTarget = Math.min(MM_MAX_SCROLL, mmScrollTarget + 240); mmScrollVel = 0; }
			if (triangle) { execMenuAction('cycle_bg'); return; }
			if (square) { mmDragActive = false; menuOpen = true; menuTab = 2; setVisible(menuPanelObj, true); refreshMenuLabels(); return; }
			if (startBtn) { mmDragActive = false; menuOpen = true; menuTab = 0; setVisible(menuPanelObj, true); refreshMenuLabels(); return; }

			var launchNow = !!cross;
			if (!touchDown && !touchReleased) mmDragActive = false;
			if (touchPressed) {
				if (ty >= 58 && ty <= 426) {
					mmDragActive = true;
					mmDragStartX = tx;
					mmDragStartY = ty;
					mmDragLastX = tx;
					mmDragLastY = ty;
					mmDragMoved = false;
					mmScrollVel = 0;
				} else {
					var hm = __nn.pk_hit_test(tx, ty);
					var topIdx = (hm in hitToMmTop) ? hitToMmTop[hm] : -1;
					if (topIdx < 0 && ty >= 6 && ty <= 48 && tx >= 600 && tx <= 944) {
						for (var ti = 0; ti < 4; ti++) {
							if (tx >= mmTopSpecs[ti].x - 2 && tx <= mmTopSpecs[ti].x + mmTopSpecs[ti].w + 2) { topIdx = ti; break; }
						}
					}
					if (topIdx >= 0) {
						mmDragActive = false;
						if (topIdx === 0) { menuOpen = true; menuTab = 1; menuSideIdx = 0; setVisible(menuPanelObj, true); refreshMenuLabels(); }
						else if (topIdx === 1) { execMenuAction('cycle_bg'); }
						else if (topIdx === 2) { menuOpen = true; menuTab = 1; menuSideIdx = 4; setVisible(menuPanelObj, true); refreshMenuLabels(); }
						else if (topIdx === 3) { __nn.quit(); }
						return;
					}
					if (hm === mmSubPrevBtn || (ty >= 442 && ty <= 490 && tx >= 430 && tx <= 470)) {
						cycleSubModeFor(ALL_MODES[mainMenuFocus].id, -1); mainMenuSubDirty = true; refreshMainMenu(); return;
					}
					if (hm === mmSubBtn || hm === mmSubNextBtn || (ty >= 442 && ty <= 490 && tx >= 471 && tx <= 738)) {
						cycleSubModeFor(ALL_MODES[mainMenuFocus].id, 1); mainMenuSubDirty = true; refreshMainMenu(); return;
					}
					if (hm === mmStartBtn || (ty >= 440 && ty <= 492 && tx >= 750 && tx <= 940)) {
						launchNow = true;
					}
				}
			} else if (touchDown && mmDragActive) {
				var ddx = tx - mmDragLastX;
				if (Math.abs(tx - mmDragStartX) > 14) mmDragMoved = true;
				if (mmDragMoved && ddx !== 0) {
					mmScrollX = Math.max(0, Math.min(MM_MAX_SCROLL, mmScrollX - ddx));
					mmScrollTarget = mmScrollX;
					mmScrollVel = -ddx;
				}
				mmDragLastX = tx;
				mmDragLastY = ty;
			} else if (touchReleased && mmDragActive) {
				mmDragActive = false;
				if (!mmDragMoved) {
					var tapX = (tx > 0 || ty > 0) ? tx : mmDragLastX;
					var tapY = (tx > 0 || ty > 0) ? ty : mmDragLastY;
					for (var mIdx = 0; mIdx < ALL_MODES.length; mIdx++) {
						var cx0 = 20 + mIdx * MM_STRIDE - mmScrollX;
						var cy0 = (mIdx === mainMenuFocus) ? 64 : 70;
						if (tapX >= cx0 - 4 && tapX <= cx0 + 106 && tapY >= cy0 - 6 && tapY <= cy0 + 346) {
							if (mIdx === mainMenuFocus) {
								launchNow = true;
							} else {
								mainMenuFocus = mIdx;
								splashScrollToFocus(mIdx, false);
								refreshMainMenu();
							}
							break;
						}
					}
				}
			}

			// Smooth 60 FPS inertia & center-focus ease-out glide
			if (!mmDragActive) {
				if (Math.abs(mmScrollVel) > 0.3) {
					mmScrollX += mmScrollVel;
					mmScrollVel *= 0.86;
					if (mmScrollX < 0) { mmScrollX = 0; mmScrollVel = 0; }
					if (mmScrollX > MM_MAX_SCROLL) { mmScrollX = MM_MAX_SCROLL; mmScrollVel = 0; }
					mmScrollTarget = mmScrollX;
				} else {
					var sdiff = mmScrollTarget - mmScrollX;
					if (Math.abs(sdiff) > 0.5) mmScrollX += sdiff * 0.24;
					else mmScrollX = mmScrollTarget;
				}
			}
			if (Math.round(mmScrollX) !== mmLastDrawnScroll) {
				updateMainMenuStripPositions();
			}

			if (launchNow) {
				var targetM = ALL_MODES[mainMenuFocus].id;
				if (targetM === (readCfg().mode || 'identity') && !mainMenuSubDirty && isLiveMatchReady(nn)) { mainMenuOpen = false; refreshMainMenu(); }
				else { mainMenuSubDirty = false; switchModeNow(targetM); }
			}
			return;
		}

		// Touch tracking for Android finger-swipe >12 hand scroll & >=360ms long-press card tooltip
		if (touchPressed) {
			touchStartX = tx; touchStartY = ty;
			touchStartMs = __nn.now();
			touchStartHit = __nn.pk_hit_test(tx, ty);
			touchDragged = false; touchLastDragX = tx;
			touchLongTriggered = false; touchLongCardUndo = null;
		}
		if (touchDown && !touchPressed) {
			// Battle log modal: smooth natural vertical finger-drag scrolling & direct golden scrollbar scrubbing!
			if (logOpen && logDragActive) {
				var maxOffLog = Math.max(0, logTotalEntries - LOG_ROWS);
				var nextLogOff = logScrollOff;
				if (logDragScrollbar) {
					nextLogOff = maxOffLog > 0 ? Math.max(0, Math.min(maxOffLog, Math.round(((ty - 95) / 344) * maxOffLog))) : 0;
				} else {
					var dyLog = ty - logDragStartY;
					if (Math.abs(dyLog) >= 6) logDragMoved = true;
					nextLogOff = Math.max(0, Math.min(maxOffLog, logDragStartOff + Math.round(-dyLog / 26)));
				}
				if (nextLogOff !== logScrollOff) {
					logScrollOff = nextLogOff;
					refreshLogPanel();
				}
			}
			var anyModal = menuOpen || inspectOpen || logOpen || pileOpen || overOpen || moveActive || zonePickActive || allyHandOpen || activeDlgCount > 0;
			if (!anyModal && Math.abs(tx - touchStartX) >= 18) touchDragged = true;
			if (!anyModal && totalHandCount > MAX_HAND && touchStartY >= 404 && touchStartX >= 200 && touchStartX <= 730) {
				var dragDx = tx - touchLastDragX;
				if (Math.abs(dragDx) >= 44) {
					var steps = (dragDx / 44) | 0;
					handOffset = Math.max(0, Math.min(totalHandCount - MAX_HAND, handOffset - steps));
					focusHandIdx = Math.max(handOffset, Math.min(handOffset + MAX_HAND - 1, focusHandIdx));
					touchLastDragX += steps * 44;
					touchDragged = true;
					hideCardTooltip();
				}
			}
			if (!anyModal && !touchDragged && !touchLongTriggered && (__nn.now() - touchStartMs) >= 360) {
				var lpCard = null;
				if (touchStartHit in hitToHandIdx) lpCard = handPool[hitToHandIdx[touchStartHit]].cardObj;
				else if (touchStartHit in hitToEquipIdx) lpCard = equipPool[hitToEquipIdx[touchStartHit]].cardObj;
				if (lpCard && lpCard.name && nn) {
					touchLongTriggered = true;
					if (touchLongCardUndo && touchLongCardUndo.classList && touchLongCardUndo.classList.contains('selected')) {
						g.__nnClick.card(touchLongCardUndo);
					}
					touchLongCardUndo = null;
					showCardTooltip(lpCard, tx, nn.get, nn.lib);
				}
			}
		}
		if (touchReleased) {
			if (cardTipOpen) hideCardTooltip();
			touchDragged = false; touchLongTriggered = false; touchLongCardUndo = null;
			logDragActive = false; logDragScrollbar = false; logDragMoved = false;
		}

		// Victory / Defeat settlement modal (`overPanel`: × 再来一局 / ○ 查看终局 / □ 模式封面)
		if (overOpen) {
			if (touchPressed) {
				var hov = __nn.pk_hit_test(tx, ty);
				if (hov === overRematchBtn) { overOpen = false; setVisible(overPanelObj, false); __nn.reload(); return; }
				if (hov === overCloseBtn || hov === overBackdrop) { overOpen = false; setVisible(overPanelObj, false); return; }
				if (hov === overCoverBtn) { overOpen = false; setVisible(overPanelObj, false); openMainMenuCover(); return; }
			}
			if (cross) { overOpen = false; setVisible(overPanelObj, false); __nn.reload(); return; }
			if (circle) { overOpen = false; setVisible(overPanelObj, false); return; }
			if (square) { overOpen = false; setVisible(overPanelObj, false); openMainMenuCover(); return; }
			return;
		}

		// Global hardware hotkeys (START / SELECT / TRIANGLE)
		if (startBtn) {
			var nm = !menuOpen;
			closeAllOverlays();
			menuOpen = nm;
			setVisible(menuPanelObj, menuOpen);
			if (menuOpen) refreshMenuLabels();
			return;
		}
		if (selectBtn && !mainMenuOpen) {
			var nl = !logOpen;
			closeAllOverlays();
			logScrollOff = 0;
			logOpen = nl;
			setVisible(logPanelObj, logOpen);
			if (logOpen) refreshLogPanel();
			return;
		}
		if (triangle && !menuOpen && !mainMenuOpen) {
			var ni = !inspectOpen;
			closeAllOverlays();
			if (ni && battleZone === 1 && chessBoardActive && chessCells[chessCursorIdx] && chessCells[chessCursorIdx].player) {
				openInspectorForPlayer(chessCells[chessCursorIdx].player, nn && nn.game);
				return;
			}
			if (ni && battleZone === 1 && stoneBoardActive && stoneMinions[stoneCursorRow] && stoneMinions[stoneCursorRow][stoneCursorCol] && stoneMinions[stoneCursorRow][stoneCursorCol].player) {
				openInspectorForPlayer(stoneMinions[stoneCursorRow][stoneCursorCol].player, nn && nn.game);
				return;
			}
			inspectOpen = ni;
			setVisible(inspectPanelObj, inspectOpen);
			if (inspectOpen) {
				inspSkillPage = 0;
				inspectCharId = '';
				if (activeDlgCount > 0 && dlgBtnPool[focusDlgIdx] && dlgBtnPool[focusDlgIdx].btnNode) {
					var focLnk = dlgBtnPool[focusDlgIdx].btnNode.link;
					if (typeof focLnk === 'string' && nn && nn.lib && nn.lib.character && nn.lib.character[focLnk]) {
						inspectCharId = focLnk;
					}
				}
				if (!inspectCharId) inspectPlayerIdx = focusSeatIdx >= 0 ? (focusSeatIdx + 1) : 0;
				refreshInspectPanel();
			}
			return;
		}

		// Touch routing
		if (touchPressed) {
			var hit = __nn.pk_hit_test(tx, ty);
			if (hit === menuBtn) {
				if (menuOpen || inspectOpen || logOpen || pileOpen || allyHandOpen) closeAllOverlays();
				else setSystemBarOpen(!systemBarOpen);
				return;
			}
			if (hit === sysMenuBtn) { closeAllOverlays(); menuOpen = true; setVisible(menuPanelObj, true); refreshMenuLabels(); return; }
			if (hit === sysCoverBtn) { openMainMenuCover(); return; }
			if (hit === sysReloadBtn) { closeAllOverlays(); __nn.reload(); return; }
			if (hit === autoTopBtn) { toggleAutoAI(nn); setSystemBarOpen(false); return; }
			if (hit === inspectBtn) { closeAllOverlays(); inspectOpen = true; setVisible(inspectPanelObj, true); inspSkillPage = 0; inspectPlayerIdx = 0; refreshInspectPanel(); return; }
			if (hit === logBtn || hit === logSideBtn) {
				var nl2 = !logOpen; closeAllOverlays(); logScrollOff = 0; logOpen = nl2; setVisible(logPanelObj, logOpen); if (logOpen) refreshLogPanel(); return;
			}
			if (hit === pilePill || hit === deckPileBtn || hit === pileSysBtn) {
				var np = !pileOpen; closeAllOverlays(); pileOpen = np; setVisible(pilePanelObj, pileOpen); if (pileOpen) refreshPilePanel(); return;
			}
			if (systemBarOpen && !menuOpen && !inspectOpen && !logOpen && !pileOpen && !allyHandOpen) {
				setSystemBarOpen(false);
				if (hit === stage || hit === 0 || hit === dlgOverlay) return;
			}
			if (cardInspectOpen) {
				if (hit === cardInspCloseBtn || hit === cardInspBackdrop) {
					cardInspectOpen = false; cardInspPage = 0; setVisible(cardInspPanelObj, false);
				} else if (hit === cardInspPageBtn || hit === cardInspDescBox) {
					cardInspPage++; refreshCardInspectPanel();
				} else if (hit === cardInspPrevBtn) {
					cardInspPage = 0; cardInspIdx--; refreshCardInspectPanel();
				} else if (hit === cardInspNextBtn) {
					cardInspPage = 0; cardInspIdx++; refreshCardInspectPanel();
				} else if (hit === cardInspVoiceBtn) {
					previewCardInspectAudio(cardInspCurId);
				}
				return;
			}
			if (inspectOpen) {
				if (hit === inspCloseBtn || hit === inspBackdrop) {
					if (inspectReturnToMenu) { inspectOpen = false; inspectCharId = ''; inspectReturnToMenu = false; inspSkillPage = 0; setVisible(inspectPanelObj, false); }
					else closeAllOverlays();
				} else if (hit === inspSkillPageBtn || (hit === inspSkillBox && inspSkillPageObj._vis)) {
					inspSkillPage++; refreshInspectPanel();
				} else if (hit === inspPrevBtn && !inspectCharId) {
					inspSkillPage = 0; inspectPlayerIdx--; refreshInspectPanel();
				} else if (hit === inspNextBtn && !inspectCharId) {
					inspSkillPage = 0; inspectPlayerIdx++; refreshInspectPanel();
				} else if (hit === inspSkinBtn && inspCurrentCharId) {
					cycleHeroSkin(inspCurrentCharId, 1);
					refreshInspectPanel();
				} else if (hit === inspVoiceBtn || hit === inspSkillBox) {
					previewInspectorSkillAudio(nn && nn.game, nn && nn.lib);
				} else if (!inspectCharId) {
					inspSkillPage = 0; inspectPlayerIdx++; refreshInspectPanel();
				}
				return;
			}
			if (menuOpen) {
				if (hit === menuRoundBtn || hit === menuBackdrop) { closeAllOverlays(); return; }
				if (hit in hitToMenuTab) { menuTab = hitToMenuTab[hit]; menuSideIdx = 0; menuSideOff = 0; menuRightFocus = 0; menuGalleryPage = 0; refreshMenuLabels(); return; }
				if (hit in hitToMenuSide) { menuSideIdx = menuSideOff + hitToMenuSide[hit]; menuRightFocus = 0; menuGalleryPage = 0; refreshMenuLabels(); return; }
				if (hit === menuSideUpBtn) {
					var curPgU = Math.floor(menuSideIdx / MENU_SIDE_ROWS);
					var prevPgU = Math.max(0, curPgU - 1);
					menuSideIdx = prevPgU * MENU_SIDE_ROWS;
					menuSideOff = menuSideIdx;
					menuRightFocus = 0; menuGalleryPage = 0;
					refreshMenuLabels(); return;
				}
				if (hit === menuSideDnBtn) {
					var sAll = getMenuSidebarItems();
					var totPgD = Math.max(1, Math.ceil(sAll.length / MENU_SIDE_ROWS));
					var nextPgD = Math.min(totPgD - 1, Math.floor(menuSideIdx / MENU_SIDE_ROWS) + 1);
					menuSideIdx = Math.min(sAll.length - 1, nextPgD * MENU_SIDE_ROWS);
					menuSideOff = Math.min(Math.max(0, sAll.length - MENU_SIDE_ROWS), menuSideIdx);
					menuRightFocus = 0; menuGalleryPage = 0;
					refreshMenuLabels(); return;
				}
				if (menuTab === 2 || menuTab === 3) {
					if (hit === mGalToggleBtn) {
						if (menuTab === 2) toggleCharPack((getCharMenuPacks()[menuSideIdx] || ALL_CHAR_PACKS[0]).id);
						else toggleCardPack((ALL_CARD_PACKS[menuSideIdx] || ALL_CARD_PACKS[0]).id);
						return;
					}
					if (hit === mGalReloadBtn) { execMenuAction('hot_reload'); return; }
					if (hit === mGalPrevBtn) { menuGalleryPage = Math.max(0, menuGalleryPage - 1); refreshMenuLabels(); return; }
					if (hit === mGalNextBtn) { menuGalleryPage++; refreshMenuLabels(); return; }
					if (hit in hitToGalCard) {
						var gco = mGalCards[hitToGalCard[hit]];
						if (gco && gco.itemId) {
							if (gco.itemKind === 'char') openInspectorForGalleryChar(gco.itemId);
							else {
								var curPk = ALL_CARD_PACKS[menuSideIdx] || ALL_CARD_PACKS[0];
								openCardInspector(gco.itemId, collectPackCardIds(curPk.id, nn), curPk.name);
							}
						}
						return;
					}
				} else if (hit in hitToListRow) {
					menuRightFocus = hitToListRow[hit];
					execMenuAction(mListRows[menuRightFocus].action);
					return;
				}
				return;
			}
			if (pileOpen) {
				if (hit === pileTab0Btn) { pileTab = 0; refreshPilePanel(); return; }
				if (hit === pileTab1Btn) { pileTab = 1; refreshPilePanel(); return; }
				if (hit === pileCloseBtn || hit === pileBackdrop || hit !== pilePanel) { closeAllOverlays(); return; }
				return;
			}
			if (logOpen) {
				if (hit === logPrevBtn) { logScrollOff += 6; refreshLogPanel(); return; }
				if (hit === logNextBtn) { logScrollOff = Math.max(0, logScrollOff - 6); refreshLogPanel(); return; }
				if (hit === logCloseBtn || hit === logBackdrop || hit === stage || hit === 0) { closeAllOverlays(); return; }
				// Inside logInnerFrame (`x=126..834, y=87..449`): initiate smooth touch-drag scrolling or scrollbar scrubbing!
				if (tx >= 126 && tx <= 834 && ty >= 87 && ty <= 449) {
					var maxOffP = Math.max(0, logTotalEntries - LOG_ROWS);
					logDragActive = true;
					logDragStartY = ty;
					logDragStartOff = logScrollOff;
					if (tx >= 804 && tx <= 834) {
						logDragScrollbar = true;
						logDragMoved = true;
						logScrollOff = maxOffP > 0 ? Math.max(0, Math.min(maxOffP, Math.round(((ty - 95) / 344) * maxOffP))) : 0;
						refreshLogPanel();
					} else {
						logDragScrollbar = false;
						logDragMoved = false;
					}
				}
				return;
			}
			if (moveActive) {
				if (hit === moveConfirmBtn) { commitMoveDialog(nn, false); return; }
				if (hit === moveCancelBtn) { commitMoveDialog(nn, true); return; }
				if (hit === moveLeftBtn || hit === moveRightBtn) {
					var aL = moveRow === 0 ? moveTopList : moveBotList;
					var dir = hit === moveLeftBtn ? -1 : 1;
					var ni2 = moveIdx + dir;
					if (ni2 >= 0 && ni2 < aL.length) {
						var tmp = aL[moveIdx]; aL[moveIdx] = aL[ni2]; aL[ni2] = tmp;
						moveIdx = ni2;
						syncMoveDomState(nn);
					}
					return;
				}
				if (hit in hitToMoveSlot) {
					var ms = hitToMoveSlot[hit];
					tryMoveOrSwapCard(nn, ms.r, ms.c);
					return;
				}
				return;
			}
			if (zonePickActive) {
				if (hit === zoneOkBtn) { g.__nnClick.ok(); return; }
				if (hit === zoneCancelBtn) { g.__nnClick.cancel(); return; }
				if (hit in hitToZoneCard) {
					var zcHit = hitToZoneCard[hit];
					focusZoneRow = zcHit.r; focusZoneCol = zcHit.c;
					var zBtn = zoneRowCards[zcHit.r][zcHit.c].btnNode;
					if (zBtn) g.__nnClick.button(zBtn);
					return;
				}
				return;
			}
			if (brawlLobbyActive) {
				if (hit === brawlBackBtn) { openMainMenuCover(); return; }
				if (hit === brawlPrevBtn) { brawlPage = Math.max(0, brawlPage - 1); return; }
				if (hit === brawlNextBtn) {
					var bMaxP = Math.max(0, Math.ceil(_brawlList.length / BRAWL_PAGE_SIZE) - 1);
					brawlPage = Math.min(bMaxP, brawlPage + 1);
					return;
				}
				if (hit === brawlGoBtn && brawlStartDomNode) {
					dispatchDomClick(brawlStartDomNode, nn);
					return;
				}
				if (hit in hitToBrawlRow) {
					var bRow = brawlRows[hitToBrawlRow[hit]];
					if (bRow && bRow.domNode) dispatchDomClick(bRow.domNode, nn);
					return;
				}
				return;
			}
			if (allyHandOpen) {
				if (hit === allyHandCloseBtn || hit === allyHandBackdrop) {
					allyHandOpen = false;
					allyPeekPlayer = null;
					setVisible(allyHandObj, false);
				}
				return;
			}
			if (connectLobbyActive) {
				if (hit === connectBackBtn) { openMainMenuCover(); return; }
				if (hit === connectAddrWrap || hit === connectImeBtn) {
					if (typeof __nn.ime_open === 'function') {
						var curIp0 = (nn && nn.ui && nn.ui.ipnode && nn.ui.ipnode.textContent) || readCfg().last_ip || '127.0.0.1:8080';
						if (__nn.ime_open('输入联机服务器地址 (IP:端口)', curIp0, 96) === 0) imeTarget = 'connect_ip';
					}
					return;
				}
				if (hit === connectNickBtn) {
					if (typeof __nn.ime_open === 'function') {
						var curNk0 = (nn && nn.lib && nn.lib.config && nn.lib.config.connect_nickname) || readCfg().connect_nickname || '无名玩家';
						if (__nn.ime_open('输入联机昵称', curNk0, 24) === 0) imeTarget = 'connect_nick';
					}
					return;
				}
				if (hit === connectCfgBtn) {
					if (nn && nn.ui && nn.ui.click && typeof nn.ui.click.connectMenu === 'function') {
						try { nn.ui.click.connectMenu(); } catch (e) {}
					} else {
						closeAllOverlays(); menuOpen = true; menuTab = 0; setVisible(menuPanelObj, true); refreshMenuLabels();
					}
					return;
				}
				if (hit === connectReadyBtn && nn && nn.ui && nn.ui.readybutton) {
					dispatchDomClick(nn.ui.readybutton, nn);
					return;
				}
				if (hit === connectStartBtn) {
					if (nn && nn.ui && nn.ui.startbutton) dispatchDomClick(nn.ui.startbutton, nn);
					else if (nn && nn.game && typeof nn.game.send === 'function') { try { nn.game.send('start'); } catch (e) {} }
					return;
				}
				if (hit === connectKickBtn) {
					if (nn && nn.game && Array.isArray(nn.game.players) && nn.game.players.length > 1) {
						var lastP = nn.game.players[nn.game.players.length - 1];
						if (lastP && lastP !== nn.game.me && typeof nn.game.send === 'function') {
							try { nn.game.send('kick', lastP.playerid || lastP.name); } catch (e) {}
						}
					}
					return;
				}
				if (hit in hitToConnectPreset) {
					var pr = CONNECT_PRESETS[hitToConnectPreset[hit]];
					var newIp = pr.ip || (nn && nn.lib && nn.lib.hallURL) || '127.0.0.1:8080';
					if (nn && nn.ui && nn.ui.ipnode) nn.ui.ipnode.textContent = newIp;
					writeCfg({ last_ip: newIp });
					return;
				}
				if (hit === connectGoBtn && nn && nn.ui && nn.ui.ipbutton) {
					dispatchDomClick(nn.ui.ipbutton, nn);
					return;
				}
				return;
			}
			if (hit === modeWuxieBtn && nn && nn.ui) {
				if (nn.ui.click && typeof nn.ui.click.wuxie === 'function') {
					try { nn.ui.click.wuxie.call(nn.ui.wuxie); } catch (e) {}
				} else if (nn.ui.wuxie) {
					dispatchDomClick(nn.ui.wuxie, nn);
				}
				_hudDirty = true;
				return;
			}
			if (hit === modeCtxBtn && modeCtxObj.action) {
				var mca = modeCtxObj.action;
				if (mca === 'single_swap' && nn && nn.ui && nn.ui.single_swap) {
					dispatchDomClick(nn.ui.single_swap, nn);
				} else if (mca === 'zhadan' && nn && nn.ui && nn.ui.zhadan_button) {
					dispatchDomClick(nn.ui.zhadan_button, nn);
				} else if (mca === 'ally_hand') {
					allyPeekPlayer = null;
					allyHandOpen = true;
					refreshAllyHandModal(nn);
					setVisible(allyHandObj, true);
				} else if (mca === 'aozhan_info') {
					setText(topPromptTxt, '【鏖战】当前进入鏖战模式：桃仅能当作杀或闪使用或打出！');
					setVisible(promptBarObj, true);
				}
				_hudDirty = true;
				return;
			}
			if (chessBoardActive && (hit in hitToChessCell)) {
				chessCursorIdx = hitToChessCell[hit];
				activateChessCell(chessCells[chessCursorIdx], nn);
				return;
			}
			if (stoneBoardActive && (hit in hitToStoneMinion)) {
				var sLoc = hitToStoneMinion[hit];
				stoneCursorRow = sLoc.r; stoneCursorCol = sLoc.c;
				var sMo = stoneMinions[sLoc.r][sLoc.c];
				if (sMo && sMo.player) {
					if (sMo.player.classList && (sMo.player.classList.contains('selectable') || sMo.player.classList.contains('selected'))) g.__nnClick.target(sMo.player);
					else openInspectorForPlayer(sMo.player, nn && nn.game);
				}
				return;
			}
			// Battle & Choose-Character touch hits
			if (hit === sortHandBtn) { execMenuAction('cycle_sort'); return; }
			if (hit === autoSideBtn || hit === autoBannerBox) { toggleAutoAI(nn); return; }
			if (hit === handPrevBtn) {
				handOffset = Math.max(0, handOffset - 4);
				focusHandIdx = Math.max(handOffset, Math.min(Math.max(0, totalHandCount - 1), Math.min(handOffset + MAX_HAND - 1, focusHandIdx)));
				return;
			}
			if (hit === handNextBtn) {
				handOffset = Math.min(Math.max(0, totalHandCount - MAX_HAND), handOffset + 4);
				focusHandIdx = Math.max(handOffset, Math.min(Math.max(0, totalHandCount - 1), Math.min(handOffset + MAX_HAND - 1, focusHandIdx)));
				return;
			}
			if (hit === dlgPrevBtn) { dlgPage = Math.max(0, dlgPage - 1); focusDlgIdx = 0; return; }
			if (hit === dlgNextBtn) { dlgPage++; focusDlgIdx = 0; return; }
			if (hit in hitToDlgFilter) { dlgGroupFilter = hitToDlgFilter[hit]; dlgPage = 0; focusDlgIdx = 0; return; }
			if (hit in hitToDlgIdOpt) {
				var targetIdOpt = hitToDlgIdOpt[hit];
				for (var idj = 0; idj < dlgIdBtns.length; idj++) {
					if (dlgIdBtns[idj].opt.id === targetIdOpt && dlgIdBtns[idj].domNode) {
						dispatchDomClick(dlgIdBtns[idj].domNode, nn);
						return;
					}
				}
				return;
			}
			if (hit in hitToDlgSeatOpt) {
				var targetSeatPos = hitToDlgSeatOpt[hit];
				for (var stj = 0; stj < dlgSeatBtns.length; stj++) {
					if (dlgSeatBtns[stj].pos === targetSeatPos && dlgSeatBtns[stj].domNode) {
						dispatchDomClick(dlgSeatBtns[stj].domNode, nn);
						return;
					}
				}
				return;
			}
			if (hit in hitToDlgIdx) {
				var di = hitToDlgIdx[hit];
				focusDlgIdx = di;
				var dEntry = dlgBtnPool[di];
				var bnH = dEntry && dEntry.btnNode;
				if (bnH) {
					var bk = dEntry.btnKind;
					if (bk === 'double_avatar' && nn && nn._status && nn._status.event && typeof nn._status.event.clickAvatar === 'function') {
						resetClickFlags(nn);
						nn._status.event.clickAvatar.call(bnH);
						resetClickFlags(nn);
					} else if (bk === 'connect_room' && nn && nn.ui && nn.ui.click && typeof nn.ui.click.connectroom === 'function') {
						resetClickFlags(nn);
						nn.ui.click.connectroom.call(bnH);
						resetClickFlags(nn);
					} else if (bk === 'brawl' || bk === 'stone_deck' || (bnH.classList && bnH.classList.contains('deckitem'))) {
						dispatchDomClick(bnH, nn);
					} else if (bk === 'dialogcontrol') {
						g.__nnClick.dialogcontrol(bnH);
					} else {
						g.__nnClick.button(bnH);
					}
				}
				return;
			}
			if (hit in hitToCtrlIdx) {
				var co2 = ctrlPool[hitToCtrlIdx[hit]];
				if (co2 && co2.node && !co2.disabled) {
					if (co2.kind === 'ok') g.__nnClick.ok(co2.node);
					else if (co2.kind === 'cancel') g.__nnClick.cancel(co2.node);
					else if (co2.kind === 'dom_btn') dispatchDomClick(co2.node, nn);
					else g.__nnClick.control(co2.node);
				}
				return;
			}
			if (hit in hitToSkillIdx) {
				var skHit = meSkillPool[hitToSkillIdx[hit]];
				if (skHit && skHit.ctrlNode) g.__nnClick.control(skHit.ctrlNode);
				return;
			}
			if (hit in hitToHandIdx) {
				var hObj = handPool[hitToHandIdx[hit]];
				if (hObj && hObj.cardObj) {
					focusHandIdx = handOffset + hitToHandIdx[hit];
					var wasSel = !!(hObj.cardObj.classList && hObj.cardObj.classList.contains('selected'));
					g.__nnClick.card(hObj.cardObj);
					if (!wasSel && hObj.cardObj.classList && hObj.cardObj.classList.contains('selected')) {
						touchLongCardUndo = hObj.cardObj;
					}
				}
				return;
			}
			if (hit in hitToEquipIdx) {
				var eqObj = equipPool[hitToEquipIdx[hit]];
				var eqC2 = eqObj && eqObj.cardObj;
				if (eqC2 && eqC2.classList && (eqC2.classList.contains('selectable') || eqC2.classList.contains('selected'))) {
					g.__nnClick.card(eqC2);
				} else if (nn && nn.game && nn.game.me && nn.game.me.classList &&
				           (nn.game.me.classList.contains('selectable') || nn.game.me.classList.contains('selected'))) {
					g.__nnClick.target(nn.game.me);
				} else if (eqC2) {
					g.__nnClick.card(eqC2);
				}
				return;
			}
			if (hit in hitToSeatPeekIdx) {
				var pIdx = hitToSeatPeekIdx[hit];
				var pPl = seatPool[pIdx] && seatPool[pIdx].player;
				if (pPl) {
					closeAllOverlays();
					allyPeekPlayer = pPl;
					allyHandOpen = true;
					refreshAllyHandModal(nn);
					setVisible(allyHandObj, true);
				}
				return;
			}
			if (hit in hitToSeatIdIdx) {
				var sid = hitToSeatIdIdx[hit];
				var sp = seatPool[sid].player;
				if (sp && !sp.identityShown && sp.identity !== 'zhu') {
					var gk = sp.playerid || ('seat_' + sid);
					var seq = ['', 'zhong', 'fan', 'nei'];
					var curG = seatGuessedId[gk] || '';
					seatGuessedId[gk] = seq[(seq.indexOf(curG) + 1) % seq.length];
				}
				return;
			}
			if (hit in hitToSeatIdx) {
				var sIdx2 = hitToSeatIdx[hit];
				focusSeatIdx = sIdx2;
				var sp2 = seatPool[sIdx2].player;
				if (sp2) {
					if (sp2.classList && (sp2.classList.contains('selectable') || sp2.classList.contains('selected'))) g.__nnClick.target(sp2);
					else openInspectorForPlayer(sp2, nn && nn.game);
				}
				return;
			}
			if (hit === meCardBox && nn && nn.game && nn.game.me) {
				if (nn.game.me.classList && (nn.game.me.classList.contains('selectable') || nn.game.me.classList.contains('selected'))) g.__nnClick.target(nn.game.me);
				else openInspectorForPlayer(nn.game.me, nn.game);
				return;
			}
			if (hit === stage || hit === 0) {
				if (nn && nn.ui && nn.ui.selected) {
					var st = (nn.ui.selected.targets || []).slice();
					for (var ut = 0; ut < st.length; ut++) g.__nnClick.target(st[ut]);
					var sc = (nn.ui.selected.cards || []).slice();
					for (var uc = 0; uc < sc.length; uc++) g.__nnClick.card(sc[uc]);
				}
				return;
			}
		}

		// Hardware D-Pad / Button controls inside modals
		if (cardInspectOpen) {
			if (circle) { cardInspectOpen = false; cardInspPage = 0; setVisible(cardInspPanelObj, false); }
			else if (cross) previewCardInspectAudio(cardInspCurId);
			else if (up) { cardInspPage--; refreshCardInspectPanel(); }
			else if (down) { cardInspPage++; refreshCardInspectPanel(); }
			else if (left) { cardInspPage = 0; cardInspIdx--; refreshCardInspectPanel(); }
			else if (right) { cardInspPage = 0; cardInspIdx++; refreshCardInspectPanel(); }
			return;
		}
		if (inspectOpen) {
			if (circle) {
				if (inspectReturnToMenu) {
					inspectOpen = false; inspectCharId = ''; inspectReturnToMenu = false; inspSkillPage = 0;
					setVisible(inspectPanelObj, false);
					if (menuOpen) refreshMenuLabels();
				} else closeAllOverlays();
			} else if (square && inspCurrentCharId) {
				cycleHeroSkin(inspCurrentCharId, 1);
				refreshInspectPanel();
			} else if (cross) previewInspectorSkillAudio(nn && nn.game, nn && nn.lib);
			else if (up) { inspSkillPage--; refreshInspectPanel(); }
			else if (down) { inspSkillPage++; refreshInspectPanel(); }
			else if (!inspectCharId && left) { inspSkillPage = 0; inspectPlayerIdx--; refreshInspectPanel(); }
			else if (!inspectCharId && right) { inspSkillPage = 0; inspectPlayerIdx++; refreshInspectPanel(); }
			return;
		}
		if (menuOpen) {
			if (circle) { closeAllOverlays(); return; }
			if (lBtn) { menuTab = (menuTab + MENU_TABS.length - 1) % MENU_TABS.length; menuSideIdx = 0; menuSideOff = 0; menuRightFocus = 0; menuGalleryPage = 0; refreshMenuLabels(); return; }
			if (rBtn) { menuTab = (menuTab + 1) % MENU_TABS.length; menuSideIdx = 0; menuSideOff = 0; menuRightFocus = 0; menuGalleryPage = 0; refreshMenuLabels(); return; }
			if (up) { menuRightFocus = Math.max(0, menuRightFocus - 1); refreshMenuLabels(); return; }
			if (down) { menuRightFocus++; refreshMenuLabels(); return; }
			if (left) { menuSideIdx = Math.max(0, menuSideIdx - 1); refreshMenuLabels(); return; }
			if (right) { menuSideIdx++; refreshMenuLabels(); return; }
			if (cross) {
				if (menuTab === 2) toggleCharPack((getCharMenuPacks()[menuSideIdx] || ALL_CHAR_PACKS[0]).id);
				else if (menuTab === 3) toggleCardPack((ALL_CARD_PACKS[menuSideIdx] || ALL_CARD_PACKS[0]).id);
				else if (mListRows[menuRightFocus]) execMenuAction(mListRows[menuRightFocus].action);
				return;
			}
			if (square) { closeAllOverlays(); return; }
			return;
		}
		if (pileOpen) {
			if (circle) { closeAllOverlays(); return; }
			if (square || left || right) { pileTab = 1 - pileTab; refreshPilePanel(); return; }
			return;
		}
		if (logOpen) {
			if (circle) closeAllOverlays();
			else if (down || left) { logScrollOff += 5; refreshLogPanel(); }
			else if (up || right) { logScrollOff = Math.max(0, logScrollOff - 5); refreshLogPanel(); }
			return;
		}
		if (allyHandOpen) {
			if (circle || cross) closeAllOverlays();
			return;
		}
		if (moveActive) {
			if (up || down) { moveRow = 1 - moveRow; var l2 = moveRow === 0 ? moveTopList : moveBotList; if (moveIdx >= l2.length) moveIdx = Math.max(0, l2.length - 1); return; }
			if (left)  { moveIdx = Math.max(0, moveIdx - 1); return; }
			if (right) { var l3 = moveRow === 0 ? moveTopList : moveBotList; moveIdx = Math.min(Math.max(0, l3.length - 1), moveIdx + 1); return; }
			if (lBtn || rBtn) {
				var l4 = moveRow === 0 ? moveTopList : moveBotList;
				var ni3 = moveIdx + (lBtn ? -1 : 1);
				if (ni3 >= 0 && ni3 < l4.length) {
					var t0 = l4[moveIdx]; l4[moveIdx] = l4[ni3]; l4[ni3] = t0;
					moveIdx = ni3;
					syncMoveDomState(nn);
				}
				return;
			}
			if (cross) { tryMoveOrSwapCard(nn, moveRow, moveIdx); return; }
			if (square) { commitMoveDialog(nn, false); return; }
			if (circle) {
				var evM = nn && nn._status && nn._status.event;
				if (evM && !evM.forced) commitMoveDialog(nn, true);
				else commitMoveDialog(nn, false);
				return;
			}
			return;
		}
		if (zonePickActive) {
			var zRowLens = [0, 0, 0];
			for (var zrl = 0; zrl < 3; zrl++) {
				for (var zcl = 0; zcl < ZONE_ROW_CAP; zcl++) if (zoneRowCards[zrl][zcl]._vis && zoneRowCards[zrl][zcl].btnNode) zRowLens[zrl]++;
			}
			if (up || down) {
				var zStepR = down ? 1 : 2;
				for (var ztry = 0; ztry < 3; ztry++) {
					var nr = (focusZoneRow + zStepR * (ztry + 1)) % 3;
					if (zRowLens[nr] > 0) { focusZoneRow = nr; break; }
				}
				if (focusZoneCol >= zRowLens[focusZoneRow]) focusZoneCol = Math.max(0, zRowLens[focusZoneRow] - 1);
				return;
			}
			if (left) { if (zRowLens[focusZoneRow] > 0) focusZoneCol = (focusZoneCol + zRowLens[focusZoneRow] - 1) % zRowLens[focusZoneRow]; return; }
			if (right) { if (zRowLens[focusZoneRow] > 0) focusZoneCol = (focusZoneCol + 1) % zRowLens[focusZoneRow]; return; }
			if (cross) {
				var zFocBtn = zoneRowCards[focusZoneRow] && zoneRowCards[focusZoneRow][focusZoneCol] && zoneRowCards[focusZoneRow][focusZoneCol].btnNode;
				var zOkReady = !!(nn && findConfirmBtn(nn.ui, 'ok', false));
				if (zFocBtn && !(zFocBtn.classList && zFocBtn.classList.contains('selected'))) {
					g.__nnClick.button(zFocBtn);
					if (nn && findConfirmBtn(nn.ui, 'ok', false)) {
						var zEv = nn._status && nn._status.event;
						var zMaxSel = (zEv && Array.isArray(zEv.selectButton)) ? zEv.selectButton[1] : ((zEv && typeof zEv.selectButton === 'number') ? zEv.selectButton : 1);
						if (!zMaxSel || zMaxSel <= 1 || (nn.ui.selected && nn.ui.selected.buttons && nn.ui.selected.buttons.length >= zMaxSel)) {
							g.__nnClick.ok();
						}
					}
					return;
				}
				if (zOkReady) { g.__nnClick.ok(); return; }
				if (zFocBtn) g.__nnClick.button(zFocBtn);
				return;
			}
			if (circle) { g.__nnClick.cancel(); return; }
			return;
		}
		if (brawlLobbyActive) {
			var bLen = _brawlList.length;
			var bAct = 0;
			for (var ba2 = 0; ba2 < bLen; ba2++) {
				if (_brawlList[ba2].classList && _brawlList[ba2].classList.contains('active')) { bAct = ba2; break; }
			}
			var bTotP = Math.max(1, Math.ceil(bLen / BRAWL_PAGE_SIZE));
			if (up && bLen > 0) {
				var bPrev = (bAct + bLen - 1) % bLen;
				brawlPage = Math.floor(bPrev / BRAWL_PAGE_SIZE);
				dispatchDomClick(_brawlList[bPrev], nn);
				return;
			}
			if (down && bLen > 0) {
				var bNext = (bAct + 1) % bLen;
				brawlPage = Math.floor(bNext / BRAWL_PAGE_SIZE);
				dispatchDomClick(_brawlList[bNext], nn);
				return;
			}
			if ((lBtn || left) && bTotP > 1) {
				brawlPage = Math.max(0, brawlPage - 1);
				var pFirst = brawlPage * BRAWL_PAGE_SIZE;
				if (_brawlList[pFirst]) dispatchDomClick(_brawlList[pFirst], nn);
				return;
			}
			if ((rBtn || right) && bTotP > 1) {
				brawlPage = Math.min(bTotP - 1, brawlPage + 1);
				var pNextFirst = brawlPage * BRAWL_PAGE_SIZE;
				if (_brawlList[pNextFirst]) dispatchDomClick(_brawlList[pNextFirst], nn);
				return;
			}
			if (cross && brawlStartDomNode) { dispatchDomClick(brawlStartDomNode, nn); return; }
			if (circle) { openMainMenuCover(); return; }
			return;
		}
		if (connectLobbyActive) {
			if (cross && nn && nn.ui && nn.ui.ipbutton) { dispatchDomClick(nn.ui.ipbutton, nn); return; }
			if (circle) { openMainMenuCover(); return; }
			return;
		}

		// Hardware D-Pad / Face Buttons in Battle / Choose-Character
		if (square) { toggleAutoAI(nn); return; }
		if (activeDlgCount > 0 && dlgIsInteractive) {
			var dlgLim = Math.max(0, lastDlgPageCount - 1);
			// Collect enabled bottom controls (`更换`, `自由选将`, `确定`, `取消`, classic 左慈 skill controls)
			var dlgVisCtrls = [];
			for (var dci = 0; dci < MAX_CONTROLS; dci++) {
				if (ctrlPool[dci]._vis && ctrlPool[dci].node && !ctrlPool[dci].disabled) dlgVisCtrls.push(dci);
			}
			// `chooseButtonTarget`: check whether any battlefield player is currently selectable/selected so controller can pick targets cleanly!
			var dlgLiveOpps = 0, dlgAnyTargetCan = false;
			var dlgMeTargetable = !!(nn && nn.game && nn.game.me && nn.game.me.classList &&
				(nn.game.me.classList.contains('selectable') || nn.game.me.classList.contains('selected')));
			if (dlgTargetPickActive) {
				for (var dto = 0; dto < MAX_OPP_SEATS; dto++) {
					if (seatPool[dto].player) {
						dlgLiveOpps++;
						if (seatPool[dto].player.classList && (seatPool[dto].player.classList.contains('selectable') || seatPool[dto].player.classList.contains('selected'))) {
							dlgAnyTargetCan = true;
						}
					}
				}
				if (dlgMeTargetable) dlgAnyTargetCan = true;
				var dlgTotTgts = dlgLiveOpps + (dlgMeTargetable ? 1 : 0);
				if (!dlgAnyTargetCan) dlgTargetPickFocus = false;
				if (dlgTargetPickFocus && dlgTotTgts > 0) {
					if (focusSeatIdx < 0 || focusSeatIdx >= dlgTotTgts) focusSeatIdx = 0;
					if (left) { focusSeatIdx = (focusSeatIdx + dlgTotTgts - 1) % dlgTotTgts; return; }
					if (right) { focusSeatIdx = (focusSeatIdx + 1) % dlgTotTgts; return; }
					if (down) { dlgTargetPickFocus = false; return; }
					if (cross) {
						var tpDlg = (focusSeatIdx === dlgLiveOpps && dlgMeTargetable) ? nn.game.me : (seatPool[focusSeatIdx] && seatPool[focusSeatIdx].player);
						if (tpDlg && tpDlg.classList && (tpDlg.classList.contains('selectable') || tpDlg.classList.contains('selected'))) {
							g.__nnClick.target(tpDlg);
						}
						var okTgtDlg = nn && findConfirmBtn(nn.ui, 'ok', false);
						if (okTgtDlg) { g.__nnClick.ok(okTgtDlg); dlgTargetPickFocus = false; }
						return;
					}
					if (circle) { dlgTargetPickFocus = false; return; }
				}
			} else {
				dlgTargetPickFocus = false;
			}
			// Dual dialog+control focus (classic 左慈 `huashen_cost`, Guozhan `更换`/`自由选将`/`确定`, etc.)
			if (dlgCtrlFocus && dlgVisCtrls.length > 0) {
				var curPosC = dlgVisCtrls.indexOf(focusCtrlIdx);
				if (curPosC < 0) { focusCtrlIdx = dlgVisCtrls[0]; curPosC = 0; }
				if (left) { focusCtrlIdx = dlgVisCtrls[(curPosC + dlgVisCtrls.length - 1) % dlgVisCtrls.length]; return; }
				if (right) { focusCtrlIdx = dlgVisCtrls[(curPosC + 1) % dlgVisCtrls.length]; return; }
				if (up) { dlgCtrlFocus = false; return; }
				if (cross) {
					var dcO = ctrlPool[focusCtrlIdx];
					if (dcO && dcO.node && !dcO.disabled) {
						dlgCtrlFocus = false;
						if (dcO.kind === 'ok') g.__nnClick.ok(dcO.node);
						else if (dcO.kind === 'cancel') g.__nnClick.cancel(dcO.node);
						else if (dcO.kind === 'dom_btn') dispatchDomClick(dcO.node, nn);
						else g.__nnClick.control(dcO.node);
					}
					return;
				}
				if (circle) {
					if (hasCustomCtrlNow) {
						// Unselect currently chosen Huashen hero to return to hero selection
						for (var uxi = 0; uxi < lastDlgPageCount; uxi++) {
							var ubn = dlgBtnPool[uxi] && dlgBtnPool[uxi].btnNode;
							if (ubn && ubn.classList && ubn.classList.contains('selectedx')) {
								g.__nnClick.button(ubn);
								break;
							}
						}
					}
					dlgCtrlFocus = false;
					return;
				}
			} else {
				dlgCtrlFocus = false;
			}
			if (lBtn) { dlgPage = Math.max(0, dlgPage - 1); focusDlgIdx = 0; return; }
			if (rBtn) { dlgPage++; focusDlgIdx = 0; return; }
			if (left) { focusDlgIdx = Math.max(0, focusDlgIdx - 1); return; }
			if (right) { focusDlgIdx = Math.min(dlgLim, focusDlgIdx + 1); return; }
			if (up) {
				if (focusDlgIdx >= lastDlgCols) { focusDlgIdx -= lastDlgCols; return; }
				if (dlgTargetPickActive && dlgAnyTargetCan) { dlgTargetPickFocus = true; return; }
				return;
			}
			if (down) {
				if (focusDlgIdx + lastDlgCols <= dlgLim) { focusDlgIdx += lastDlgCols; return; }
				if (dlgVisCtrls.length > 0) { dlgCtrlFocus = true; focusCtrlIdx = dlgVisCtrls[0]; return; }
				return;
			}
			if (cross) {
				var dEnt = dlgBtnPool[focusDlgIdx];
				var bn = dEnt && dEnt.btnNode;
				var bk2 = dEnt && dEnt.btnKind;
				if (bn) {
					if (bk2 === 'double_avatar' && nn && nn._status && nn._status.event && typeof nn._status.event.clickAvatar === 'function') {
						resetClickFlags(nn);
						nn._status.event.clickAvatar.call(bn);
						resetClickFlags(nn);
						return;
					} else if (bk2 === 'connect_room' && nn && nn.ui && nn.ui.click && typeof nn.ui.click.connectroom === 'function') {
						resetClickFlags(nn);
						nn.ui.click.connectroom.call(bn);
						resetClickFlags(nn);
						return;
					} else if (bk2 === 'brawl') {
						if (bn.classList && bn.classList.contains('active')) {
							for (var bci = 0; bci < MAX_CONTROLS; bci++) {
								if (ctrlPool[bci]._vis && ctrlPool[bci].kind === 'dom_btn' && ctrlPool[bci].node) {
									dispatchDomClick(ctrlPool[bci].node, nn);
									return;
								}
							}
						}
						dispatchDomClick(bn, nn);
						return;
					} else if (bk2 === 'stone_deck' || (bn.classList && bn.classList.contains('deckitem'))) {
						dispatchDomClick(bn, nn);
						return;
					} else if (bk2 === 'dialogcontrol') {
						g.__nnClick.dialogcontrol(bn);
						return;
					} else {
						var wasSelDlg = !!(bn.classList && bn.classList.contains('selected'));
						var okBtnDlg0 = nn && findConfirmBtn(nn.ui, 'ok', false);
						if (wasSelDlg) {
							if (okBtnDlg0) {
								g.__nnClick.ok(okBtnDlg0);
							} else {
								// Multi-select (e.g. Guozhan 1/2): pressing × on an already-selected hero UNSELECTS it!
								g.__nnClick.button(bn);
							}
							return;
						}
						g.__nnClick.button(bn);
						var okBtnDlg = nn && findConfirmBtn(nn.ui, 'ok', false);
						if (okBtnDlg) {
							var dEv = nn._status && nn._status.event;
							var dSelMax = (dEv && Array.isArray(dEv.selectButton)) ? dEv.selectButton[1] : ((dEv && typeof dEv.selectButton === 'number') ? dEv.selectButton : 1);
							var curSelCnt = (nn.ui.selected && Array.isArray(nn.ui.selected.buttons)) ? nn.ui.selected.buttons.length : 0;
							if (!dSelMax || dSelMax <= 1 || curSelCnt >= dSelMax) {
								g.__nnClick.ok(okBtnDlg);
							}
						} else if (dlgTargetPickActive && nn && nn.ui && nn.ui.selected && nn.ui.selected.buttons && nn.ui.selected.buttons.length > 0) {
							// After picking button(s) in `chooseButtonTarget`, automatically focus selectable battlefield targets!
							for (var dto2 = 0; dto2 < MAX_OPP_SEATS; dto2++) {
								if (seatPool[dto2].player && seatPool[dto2].player.classList && seatPool[dto2].player.classList.contains('selectable')) {
									focusSeatIdx = dto2;
									dlgTargetPickFocus = true;
									break;
								}
							}
						}
						return;
					}
				}
				var okFallback = nn && findConfirmBtn(nn.ui, 'ok', false);
				if (okFallback) g.__nnClick.ok(okFallback);
				return;
			}
			if (circle) {
				if (!g.__nnClick.cancel()) {
					var closedCtrl = false;
					for (var cc0 = 0; cc0 < MAX_CONTROLS; cc0++) {
						var cco = ctrlPool[cc0];
						if (cco._vis && cco.node && !cco.disabled &&
						    (cco.node.link === 'cancel2' || cco.node.link === '返回' || cco.node.link === 'cancel')) {
							g.__nnClick.control(cco.node);
							closedCtrl = true;
							break;
						}
					}
					// In forced multi-select (e.g. Guozhan 2-hero pick), ○ unselects the most recently chosen hero!
					if (!closedCtrl && nn && nn.ui && nn.ui.selected && Array.isArray(nn.ui.selected.buttons) && nn.ui.selected.buttons.length > 0) {
						g.__nnClick.button(nn.ui.selected.buttons[nn.ui.selected.buttons.length - 1]);
					}
				}
				return;
			}
			return;
		}
		// Battle Hardware D-Pad + L/R Zone Cycling (`0=hand, 1=target/Chess/Tafang/Stone board, 2=skill, 3=equip, 4=ctrl`)
		var liveOpps = 0, activeSkillCnt = 0, activeEquipCnt = 0, activeCtrlCnt = 0, hasActionChoiceCtrl = false;
		var enabledCtrlIndices = [];
		for (var oi2 = 0; oi2 < MAX_OPP_SEATS; oi2++) if (seatPool[oi2].player) liveOpps++;
		var meTargetable = !!(nn && nn.game && nn.game.me && nn.game.me.classList &&
			(nn.game.me.classList.contains('selectable') || nn.game.me.classList.contains('selected')));
		var totalTargets = liveOpps + (meTargetable ? 1 : 0);
		var stoneRowLens = [0, 0];
		if (stoneBoardActive) {
			for (var sri = 0; sri < 2; sri++) {
				for (var sci3 = 0; sci3 < STONE_SIDE_CAP; sci3++) if (stoneMinions[sri][sci3]._vis && stoneMinions[sri][sci3].player) stoneRowLens[sri]++;
			}
		}
		var chessMaxCells = chessBoardActive ? Math.min(CHESS_CELL_CAP, Math.max(1, lastChessCols) * Math.max(1, lastChessRows)) : 0;
		var hasBoardZone = (chessBoardActive && chessMaxCells > 0) || (stoneBoardActive && (stoneRowLens[0] + stoneRowLens[1]) > 0);
		for (var ski2 = 0; ski2 < MAX_SKILLS; ski2++) if (meSkillPool[ski2]._vis && meSkillPool[ski2].isActive && meSkillPool[ski2].ctrlNode) activeSkillCnt++;
		for (var eqi2 = 0; eqi2 < MAX_EQUIPS; eqi2++) if (equipPool[eqi2]._vis && equipPool[eqi2].cardObj) activeEquipCnt++;
		for (var cti2 = 0; cti2 < MAX_CONTROLS; cti2++) {
			if (ctrlPool[cti2]._vis && ctrlPool[cti2].node && !ctrlPool[cti2].disabled) {
				activeCtrlCnt++;
				enabledCtrlIndices.push(cti2);
				if (ctrlPool[cti2].kind === 'ctrl' || ctrlPool[cti2].kind === 'dom_btn') hasActionChoiceCtrl = true;
			}
		}
		if (battleZone === 2 && activeSkillCnt === 0) battleZone = 0;
		if (battleZone === 3 && activeEquipCnt === 0) battleZone = 0;
		if (battleZone === 1 && !hasBoardZone && totalTargets === 0) battleZone = 0;
		if (battleZone === 4 && activeCtrlCnt === 0) battleZone = 0;
		if (battleZone === 1 && !hasBoardZone && focusSeatIdx >= totalTargets) focusSeatIdx = Math.max(0, totalTargets - 1);
		// Auto-focus control bar on `chooseControl` from ANY previous battleZone (fixes Guozhan 知己知彼/先驱/水淹七军/明置 after target or skill selection!)
		var evNowB = nn && nn._status && nn._status.event;
		if (hasActionChoiceCtrl && evNowB && evNowB.name === 'chooseControl') {
			battleZone = 4;
			if (enabledCtrlIndices.indexOf(focusCtrlIdx) < 0) focusCtrlIdx = enabledCtrlIndices[0];
		} else if (battleZone === 4 && enabledCtrlIndices.length > 0 && enabledCtrlIndices.indexOf(focusCtrlIdx) < 0) {
			focusCtrlIdx = enabledCtrlIndices[0];
		} else if (battleZone === 0 && chessBoardActive && nn && nn.ui &&
			((Array.isArray(nn.ui.movegrids) && nn.ui.movegrids.length > 0) || (evNowB && Array.isArray(evNowB.playergrids) && evNowB.playergrids.length > 0))) {
			battleZone = 1;
		}

		if (lBtn || rBtn) {
			var zDir = rBtn ? 1 : 4;
			for (var zTry = 0; zTry < 5; zTry++) {
				battleZone = (battleZone + zDir) % 5;
				if (battleZone === 0) break;
				if (battleZone === 1 && (hasBoardZone || totalTargets > 0)) {
					if (!hasBoardZone && (focusSeatIdx < 0 || focusSeatIdx >= totalTargets)) focusSeatIdx = 0;
					break;
				}
				if (battleZone === 2 && activeSkillCnt > 0) { focusSkillIdx = 0; break; }
				if (battleZone === 3 && activeEquipCnt > 0) { focusEquipIdx = 0; break; }
				if (battleZone === 4 && activeCtrlCnt > 0) { focusCtrlIdx = enabledCtrlIndices[0]; break; }
			}
			return;
		}
		if (left) {
			if (battleZone === 4 && enabledCtrlIndices.length > 0) {
				var ePosL = enabledCtrlIndices.indexOf(focusCtrlIdx);
				focusCtrlIdx = enabledCtrlIndices[(ePosL < 0 ? 0 : (ePosL + enabledCtrlIndices.length - 1)) % enabledCtrlIndices.length];
				return;
			}
			if (battleZone === 1 && chessBoardActive && lastChessCols > 0) {
				var cRowL = (chessCursorIdx / lastChessCols) | 0, cColL = chessCursorIdx % lastChessCols;
				chessCursorIdx = cRowL * lastChessCols + ((cColL + lastChessCols - 1) % lastChessCols);
				return;
			}
			if (battleZone === 1 && stoneBoardActive && stoneRowLens[stoneCursorRow] > 0) {
				stoneCursorCol = (stoneCursorCol + stoneRowLens[stoneCursorRow] - 1) % stoneRowLens[stoneCursorRow];
				return;
			}
			if (battleZone === 1 && totalTargets > 0) { focusSeatIdx = (focusSeatIdx + totalTargets - 1) % totalTargets; return; }
			if (battleZone === 3 && activeEquipCnt > 0) { focusEquipIdx = (focusEquipIdx + activeEquipCnt - 1) % activeEquipCnt; return; }
			battleZone = 0;
			if (focusHandIdx > 0) focusHandIdx--;
			if (focusHandIdx < handOffset) handOffset = focusHandIdx;
			return;
		}
		if (right) {
			if (battleZone === 4 && enabledCtrlIndices.length > 0) {
				var ePosR = enabledCtrlIndices.indexOf(focusCtrlIdx);
				focusCtrlIdx = enabledCtrlIndices[(ePosR < 0 ? 0 : (ePosR + 1)) % enabledCtrlIndices.length];
				return;
			}
			if (battleZone === 1 && chessBoardActive && lastChessCols > 0) {
				var cRowR = (chessCursorIdx / lastChessCols) | 0, cColR = chessCursorIdx % lastChessCols;
				chessCursorIdx = cRowR * lastChessCols + ((cColR + 1) % lastChessCols);
				return;
			}
			if (battleZone === 1 && stoneBoardActive && stoneRowLens[stoneCursorRow] > 0) {
				stoneCursorCol = (stoneCursorCol + 1) % stoneRowLens[stoneCursorRow];
				return;
			}
			if (battleZone === 1 && totalTargets > 0) { focusSeatIdx = (focusSeatIdx + 1) % totalTargets; return; }
			if (battleZone === 3 && activeEquipCnt > 0) { focusEquipIdx = (focusEquipIdx + 1) % activeEquipCnt; return; }
			battleZone = 0;
			if (focusHandIdx + 1 < totalHandCount) focusHandIdx++;
			if (focusHandIdx >= handOffset + MAX_HAND) handOffset = focusHandIdx - MAX_HAND + 1;
			return;
		}
		if (up || down) {
			if (battleZone === 2 && activeSkillCnt > 0) {
				focusSkillIdx = (focusSkillIdx + (down ? 1 : activeSkillCnt - 1)) % activeSkillCnt;
				return;
			}
			if (battleZone === 3 && activeEquipCnt > 0) {
				focusEquipIdx = (focusEquipIdx + (down ? 1 : activeEquipCnt - 1)) % activeEquipCnt;
				return;
			}
			if (chessBoardActive && lastChessCols > 0 && lastChessRows > 0) {
				if (battleZone !== 1) { battleZone = 1; return; }
				var cRowV = (chessCursorIdx / lastChessCols) | 0, cColV = chessCursorIdx % lastChessCols;
				var nRowV = (cRowV + (down ? 1 : lastChessRows - 1)) % lastChessRows;
				chessCursorIdx = Math.min(chessMaxCells - 1, nRowV * lastChessCols + cColV);
				return;
			}
			if (stoneBoardActive && (stoneRowLens[0] + stoneRowLens[1]) > 0) {
				if (battleZone !== 1) {
					battleZone = 1;
					if (stoneRowLens[stoneCursorRow] === 0) stoneCursorRow = 1 - stoneCursorRow;
					stoneCursorCol = Math.min(Math.max(0, stoneRowLens[stoneCursorRow] - 1), stoneCursorCol);
					return;
				}
				var nxtSR = 1 - stoneCursorRow;
				if (stoneRowLens[nxtSR] > 0) {
					stoneCursorRow = nxtSR;
					stoneCursorCol = Math.min(stoneRowLens[nxtSR] - 1, stoneCursorCol);
				}
				return;
			}
			if (totalTargets > 0) {
				focusSeatIdx = (focusSeatIdx < 0 ? 0 : (focusSeatIdx + (up ? 1 : totalTargets - 1) + totalTargets) % totalTargets);
				// Auto-switch to target zone if any opponent or self is currently selectable so `↑/↓ + ×` picks targets seamlessly!
				var anyTgtCan = meTargetable;
				for (var tc2 = 0; !anyTgtCan && tc2 < liveOpps; tc2++) {
					var tp2 = seatPool[tc2].player;
					if (tp2 && tp2.classList && (tp2.classList.contains('selectable') || tp2.classList.contains('selected'))) { anyTgtCan = true; break; }
				}
				if (anyTgtCan) battleZone = 1;
			}
			return;
		}
		if (cross) {
			var okNodeNow = nn && findConfirmBtn(nn.ui, 'ok', false);
			var okReadyNow = !!okNodeNow;
			if (battleZone === 4 && ctrlPool[focusCtrlIdx] && ctrlPool[focusCtrlIdx]._vis && ctrlPool[focusCtrlIdx].node && !ctrlPool[focusCtrlIdx].disabled) {
				var cfO = ctrlPool[focusCtrlIdx];
				if (cfO.kind === 'ok') g.__nnClick.ok(cfO.node);
				else if (cfO.kind === 'cancel') g.__nnClick.cancel(cfO.node);
				else if (cfO.kind === 'dom_btn') dispatchDomClick(cfO.node, nn);
				else g.__nnClick.control(cfO.node);
				battleZone = 0;
				return;
			}
			if (battleZone === 1 && chessBoardActive && chessCells[chessCursorIdx]) {
				var ccNow = chessCells[chessCursorIdx];
				if (ccNow.placeNode || ccNow.moveNode || ccNow.obsNode || ccNow.player) {
					activateChessCell(ccNow, nn);
					return;
				}
				if (okReadyNow) { g.__nnClick.ok(okNodeNow); return; }
				return;
			}
			if (battleZone === 1 && stoneBoardActive && stoneMinions[stoneCursorRow] && stoneMinions[stoneCursorRow][stoneCursorCol]) {
				var smNow = stoneMinions[stoneCursorRow][stoneCursorCol];
				if (smNow && smNow.player) {
					if (smNow.player.classList && (smNow.player.classList.contains('selectable') || smNow.player.classList.contains('selected'))) {
						g.__nnClick.target(smNow.player);
						return;
					}
					if (okReadyNow) { g.__nnClick.ok(okNodeNow); return; }
					openInspectorForPlayer(smNow.player, nn && nn.game);
					return;
				}
			}
			if (battleZone === 1 && focusSeatIdx >= 0) {
				var tpSel = (focusSeatIdx === liveOpps && meTargetable) ? (nn && nn.game && nn.game.me) : (seatPool[focusSeatIdx] && seatPool[focusSeatIdx].player);
				if (tpSel && tpSel.classList && (tpSel.classList.contains('selectable') || tpSel.classList.contains('selected'))) {
					g.__nnClick.target(tpSel);
					return;
				}
			}
			if (battleZone === 2 && meSkillPool[focusSkillIdx] && meSkillPool[focusSkillIdx].ctrlNode) {
				g.__nnClick.control(meSkillPool[focusSkillIdx].ctrlNode);
				battleZone = 0;
				return;
			}
			if (battleZone === 3 && equipPool[focusEquipIdx] && equipPool[focusEquipIdx].cardObj) {
				var ecF = equipPool[focusEquipIdx].cardObj;
				if (ecF.classList && (ecF.classList.contains('selectable') || ecF.classList.contains('selected'))) {
					g.__nnClick.card(ecF);
					return;
				}
			}
			// On multi-card `[1, N]` skills (e.g. 制衡/仁德), select focused unselected selectable card FIRST before confirming!
			var hc2 = handPool[focusHandIdx - handOffset] && handPool[focusHandIdx - handOffset].cardObj;
			if (hc2 && hc2.classList && hc2.classList.contains('selectable') && !hc2.classList.contains('selected')) {
				g.__nnClick.card(hc2);
				return;
			}
			if (okReadyNow && nn.ui.selected && ((nn.ui.selected.cards && nn.ui.selected.cards.length > 0) || (nn.ui.selected.targets && nn.ui.selected.targets.length > 0) || (nn._status && nn._status.event && nn._status.event.name === 'chooseBool'))) {
				g.__nnClick.ok(okNodeNow);
				battleZone = 0;
				return;
			}
			if (hc2 && hc2.classList && (hc2.classList.contains('selectable') || hc2.classList.contains('selected'))) {
				g.__nnClick.card(hc2);
				return;
			}
			// Fallback: if no hand card is selectable (e.g. equip-only discard), click first selectable equip or confirm!
			for (var eqf = 0; eqf < MAX_EQUIPS; eqf++) {
				var eqC = equipPool[eqf] && equipPool[eqf].cardObj;
				if (eqC && eqC.classList && eqC.classList.contains('selectable')) { g.__nnClick.card(eqC); return; }
			}
			if (okReadyNow) { g.__nnClick.ok(okNodeNow); return; }
			return;
		}
		if (circle && nn && nn.ui) {
			battleZone = 0;
			var evCur2 = nn._status && nn._status.event;
			if (evCur2 && evCur2.name === 'chooseControl') {
				for (var cc0b = 0; cc0b < MAX_CONTROLS; cc0b++) {
					var cco0 = ctrlPool[cc0b];
					if (cco0._vis && cco0.node && !cco0.disabled &&
					    (cco0.node.link === 'cancel2' || cco0.node.link === '返回' || cco0.node.link === 'cancel')) {
						g.__nnClick.control(cco0.node);
						return;
					}
				}
				// Single-button view-only `chooseControl` (e.g. Guozhan 知己知彼 / 先驱 `controls: ["ok"]`): ○ dismisses cleanly!
				if (Array.isArray(evCur2.controls) && evCur2.controls.length === 1 && evCur2.controls[0] === 'ok') {
					for (var ccOk = 0; ccOk < MAX_CONTROLS; ccOk++) {
						var cOk = ctrlPool[ccOk];
						if (cOk._vis && cOk.node && !cOk.disabled && (cOk.node.link === 'ok' || cOk.label === '确定')) {
							g.__nnClick.control(cOk.node);
							return;
						}
					}
				}
				return;
			}
			var cancelBtnNow = findConfirmBtn(nn.ui, 'cancel', false);
			if (cancelBtnNow) { g.__nnClick.cancel(cancelBtnNow); return; }
			for (var cc1 = 0; cc1 < MAX_CONTROLS; cc1++) {
				var cco1 = ctrlPool[cc1];
				if (cco1._vis && cco1.node && !cco1.disabled &&
				    (cco1.node.link === 'cancel2' || cco1.node.link === '返回' || cco1.node.link === 'cancel')) {
					g.__nnClick.control(cco1.node);
					return;
				}
			}
			if (evCur2 && evCur2.endButton && evCur2.type === 'phase') {
				var eb2 = (evCur2.endButton.childNodes && evCur2.endButton.childNodes.length > 0) ? evCur2.endButton.childNodes[0] : evCur2.endButton;
				if (eb2) g.__nnClick.control(eb2);
				return;
			}
			return;
		}
	}

	// ============================================================================
	// 14. Extended Scheme A FX Overlay Emitter (Hoisted Zero-Closure Helpers for 60 FPS!)
	// ============================================================================
	var _fxBuf = null, _fxIdx = 0, _fxCap = 0;
	function pushFx(k, a, b, c, d, e, f, g0, h0, i0, j0, l0) {
		if (_fxIdx > _fxCap) return;
		var fx = _fxBuf, fi = _fxIdx;
		fx[fi] = k; fx[fi + 1] = a | 0; fx[fi + 2] = b | 0; fx[fi + 3] = c | 0;
		fx[fi + 4] = d | 0; fx[fi + 5] = e | 0; fx[fi + 6] = f | 0; fx[fi + 7] = g0 | 0;
		fx[fi + 8] = h0 | 0; fx[fi + 9] = i0 | 0; fx[fi + 10] = j0 | 0; fx[fi + 11] = l0 | 0;
		_fxIdx = fi + 12;
	}
	function argb(r, g_, b_, a_) {
		var aa = a_ < 0 ? 0 : (a_ > 255 ? 255 : (a_ | 0));
		return ((aa << 24) | ((r & 255) << 16) | ((g_ & 255) << 8) | (b_ & 255)) | 0;
	}
	function drawHexGem(cx, cy, r, colRim, colBody, colFacet) {
		var rx = r * 0.86, ry = r * 0.34;
		var ro = r + 1.2, rxo = ro * 0.86, ryo = ro * 0.34;
		var ox0 = cx, oy0 = cy - ro, ox1 = cx + rxo, oy1 = cy - ryo, ox2 = cx + rxo, oy2 = cy + ryo;
		var ox3 = cx, oy3 = cy + ro, ox4 = cx - rxo, oy4 = cy + ryo, ox5 = cx - rxo, oy5 = cy - ryo;
		pushFx(8, ox0*16, oy0*16, ox1*16, oy1*16, ox2*16, oy2*16, colRim, 0, 0, 0, 0);
		pushFx(8, ox0*16, oy0*16, ox2*16, oy2*16, ox3*16, oy3*16, colRim, 0, 0, 0, 0);
		pushFx(8, ox0*16, oy0*16, ox3*16, oy3*16, ox4*16, oy4*16, colRim, 0, 0, 0, 0);
		pushFx(8, ox0*16, oy0*16, ox4*16, oy4*16, ox5*16, oy5*16, colRim, 0, 0, 0, 0);
		var ix0 = cx, iy0 = cy - r, ix1 = cx + rx, iy1 = cy - ry, ix2 = cx + rx, iy2 = cy + ry;
		var ix3 = cx, iy3 = cy + r, ix4 = cx - rx, iy4 = cy + ry, ix5 = cx - rx, iy5 = cy - ry;
		pushFx(8, ix0*16, iy0*16, ix1*16, iy1*16, ix2*16, iy2*16, colBody, 0, 0, 0, 0);
		pushFx(8, ix0*16, iy0*16, ix2*16, iy2*16, ix3*16, iy3*16, colBody, 0, 0, 0, 0);
		pushFx(8, ix0*16, iy0*16, ix3*16, iy3*16, ix4*16, iy4*16, colBody, 0, 0, 0, 0);
		pushFx(8, ix0*16, iy0*16, ix4*16, iy4*16, ix5*16, iy5*16, colBody, 0, 0, 0, 0);
		if (colFacet) {
			var fx0 = cx, fy0 = cy - r * 0.76, fx1 = cx + r * 0.46, fy1 = cy - r * 0.14;
			var fx2 = cx, fy2 = cy + r * 0.16, fx3 = cx - r * 0.46, fy3 = cy - r * 0.14;
			pushFx(8, fx0*16, fy0*16, fx1*16, fy1*16, fx2*16, fy2*16, colFacet, 0, 0, 0, 0);
			pushFx(8, fx0*16, fy0*16, fx2*16, fy2*16, fx3*16, fy3*16, colFacet, 0, 0, 0, 0);
		}
	}

	function emitFxOverlay(nowMs) {
		var fx = __nn.fx_buf;
		if (!fx) return;
		if (isAnyModalOpen()) {
			__nn.fx_commit(0);
			return;
		}
		_fxBuf = fx;
		_fxIdx = 0;
		_fxCap = fx.length - 12;

		// -1. Zero-Taffy 15s Countdown Timer Bar + Live Ticking Circular Clock Hands (`ui/clock_face.png` at 232, 334)!
		if (timerBarVisible) {
			var tbFrac = 1.0 - ((nowMs % 15000) / 15000);
			var tbW = Math.max(8.0, 256.0 * tbFrac);
			pushFx(6, 352 * 16, 349 * 16, 256 * 16, 6 * 16, 0x8814100c | 0, 0, 0, 0, 0, 0, 0);
			var tbTex = AT('timer_bar');
			if (tbTex >= 0) {
				pushFx(4, tbTex, 352 * 16, 349 * 16, tbW * 16, 6 * 16, 0, 0, Math.round(4096 * tbFrac), 4096, 0xffffffff | 0, 0);
			}
		}
		if (promptBarObj._vis) {
			var clkCx = 232.0, clkCy = 334.0;
			var secAng = ((nowMs % 15000) / 15000.0) * 6.283185 - 1.570796;
			var minAng = ((nowMs % 60000) / 60000.0) * 6.283185 - 1.570796;
			pushFx(5, clkCx * 16, clkCy * 16, (clkCx + Math.cos(minAng) * 5.2) * 16, (clkCy + Math.sin(minAng) * 5.2) * 16, 1.6 * 16, 0xffe8dcc0 | 0, 0xffe8dcc0 | 0, 0, 0, 0, 0);
			pushFx(5, clkCx * 16, clkCy * 16, (clkCx + Math.cos(secAng) * 7.8) * 16, (clkCy + Math.sin(secAng) * 7.8) * 16, 1.4 * 16, 0xffffffff | 0, 0xffffe07a | 0, 0, 0, 0, 0);
		}

		// -0.8. Authentic Ten-Year「战火」1:1 Opening (`战火_背景.skel`): Bottom-Pinned Embers + Flaming Arrows + Bold Full-Screen Catapult Fireballs
		for (var zmi = zhanhuoEmbers.length - 1; zmi >= 0; zmi--) {
			var zm = zhanhuoEmbers[zmi];
			var zel = nowMs - zm.startMs;
			if (zel < 0) continue;
			if (zel >= zm.dur) { zhanhuoEmbers.splice(zmi, 1); continue; }
			var zt = zel / zm.dur;
			var zaf = (zt < 0.12 ? (zt / 0.12) : (zt > 0.74 ? ((1.0 - zt) / 0.26) : 1.0)) * zm.alpha;
			var zf = (Math.floor(zel / 80) + zm.phase) % 12;
			var zc = zf % 3, zr = (zf / 3) | 0;
			var zu0 = Math.round(((zc * 512 + 0.5) / 1536) * 4096);
			var zv0 = Math.round(((zr * 180 + 0.5) / 720) * 4096);
			var zu1 = Math.round((((zc + 1) * 512 - 0.5) / 1536) * 4096);
			var zv1 = Math.round((((zr + 1) * 180 - 0.5) / 720) * 4096);
			var zh = (zm.h0 || 316) + ((zm.h1 || 276) - (zm.h0 || 316)) * zt;
			var zy = 544.0 - zh;
			pushFx(4, zm.tex, 0, zy * 16, 960 * 16, zh * 16, zu0, zv0, zu1, zv1, argb(255, 255, 255, zaf * 255.0), 0);
		}
		for (var zai = zhanhuoArrows.length - 1; zai >= 0; zai--) {
			var za = zhanhuoArrows[zai];
			var ael = nowMs - za.startMs;
			if (ael < 0) continue;
			if (ael >= za.dur) { zhanhuoArrows.splice(zai, 1); continue; }
			var at = ael / za.dur;
			var ap = 1.0 - Math.pow(1.0 - at, 1.5);
			var aaf = (at < 0.12 ? (at / 0.12) : (at > 0.78 ? ((1.0 - at) / 0.22) : 1.0)) * za.alpha;
			var asc = za.scale0 + (za.scale1 - za.scale0) * ap;
			var aw = 768.0 * asc, ah = 548.0 * asc;
			var axP = 480.0 + za.offsetX * (1.0 - 0.55 * ap) - aw * 0.5;
			var ayP = za.startY + (za.endY - za.startY) * ap - ah * 0.35;
			var av0 = Math.round(((za.cell * 548 + 0.5) / 1096) * 4096);
			var av1 = Math.round((((za.cell + 1) * 548 - 0.5) / 1096) * 4096);
			pushFx(4, za.tex, axP * 16, ayP * 16, aw * 16, ah * 16, 2, av0, 4094, av1, argb(255, 255, 255, aaf * 255.0), 0);
		}
		for (var zfi = zhanhuoFireballs.length - 1; zfi >= 0; zfi--) {
			var zfb = zhanhuoFireballs[zfi];
			var fel = nowMs - zfb.startMs;
			if (fel < 0) continue;
			if (fel >= zfb.dur) { zhanhuoFireballs.splice(zfi, 1); continue; }
			var ft = fel / zfb.dur;
			// Smooth `战火_背景.skel` upward sweep: launches fast from bottom foreground and soars cleanly past top edge!
			var fp = 1.0 - Math.pow(1.0 - ft, 1.38);
			var faf = (ft < 0.06 ? (ft / 0.06) : (ft > 0.86 ? ((1.0 - ft) / 0.14) : 1.0)) * zfb.alpha;
			var ff = (Math.floor(fel / 58) + zfb.phase) % 10;
			var fsc = zfb.scale0 + (zfb.scale1 - zfb.scale0) * fp;
			var fw = 88.0 * fsc, fh = 364.0 * fsc;
			var fxC = zfb.startX + (zfb.endX - zfb.startX) * fp;
			var fyC = zfb.startY + (zfb.endY - zfb.startY) * fp;
			pushFx(3, zfb.frames[ff], fxC * 16, fyC * 16, fw * 16, fh * 16, zfb.cs, zfb.sn, argb(255, 255, 255, faf * 255.0), 0, 0, 0);
		}

		// -0.6. Opponent Peekable-Hand Eye Indicator (`👁`) below identity seal on 2v2 allies / known-hand seats!
		var nnNowE = g.__noname;
		// -0.5. Zero-Taffy FX Flying Cards (`$draw` / `$gain2` / `$give` parabolic flight at 60 FPS!)
		var flShTex = AT('card_shadow');
		for (var fli0 = 0; fli0 < FLY_CAP; fli0++) {
			var fl0 = flyCardPool[fli0];
			if (!fl0.active) continue;
			if (fl0.until <= nowMs || fl0.tex < 0) { fl0.active = false; continue; }
			var ft0 = (nowMs - fl0.startMs) / fl0.dur;
			if (ft0 >= 1.0) { fl0.active = false; continue; }
			if (ft0 < 0.0) ft0 = 0.0;
			var fe0 = 1.0 - (1.0 - ft0) * (1.0 - ft0) * (1.0 - ft0);
			var fx0 = fl0.sx + (fl0.tx - fl0.sx) * fe0;
			var fy0 = fl0.sy + (fl0.ty - fl0.sy) * fe0 - Math.sin(fe0 * 3.14159265) * fl0.arcH;
			if (flShTex >= 0) {
				pushFx(4, flShTex, (fx0 - 5) * 16, (fy0 - 3) * 16, (fl0.fw + 10) * 16, (fl0.fh + 10) * 16, 0, 0, 4096, 4096, 0xd8ffffff | 0, 0);
			}
			pushFx(4, fl0.tex, fx0 * 16, fy0 * 16, fl0.fw * 16, fl0.fh * 16, 0, 0, 4096, 4096, 0xffffffff | 0, 0);
		}

		// 0. Authentic Hand Card Selection Shine (`nn_ui_shousha.c:8295-8307`)
		var shTex = AT('shine');
		var cyc = (nowMs * 0.00055) % 1.0;
		var pulse = Math.sin(cyc * 3.14159265);
		for (var hfi = 0; hfi < MAX_HAND; hfi++) {
			var hfo = handPool[hfi];
			if (!hfo._vis) continue;
			// Animated subtle diagonal shine gleam clipped cleanly inside selected / focused playable card
			if (shTex >= 0 && (hfo.selected || (hfo.focused && hfo.selectable))) {
				var sa = Math.round((hfo.selected ? 46 : 28) * pulse);
				if (sa > 4) {
					var sx = hfo._x + (cyc * 1.4 - 0.2) * 80 - 22.4;
					var sy = hfo._y + (cyc * 0.8) * 114 - 13.7;
					pushFx(7, shTex, sx * 16, sy * 16, 46.4 * 16, 46.4 * 16,
					       argb(255, 246, 206, sa),
					       hfo._x * 16, hfo._y * 16, 80 * 16, 114 * 16, 0);
				}
			}
		}

		// 0A. Smooth 260ms Ghost Fade-Out of Resolved Arena Cards (gentle upward lift + shrink + alpha dissolve!)
		for (var gi = ghostTableList.length - 1; gi >= 0; gi--) {
			var gt = ghostTableList[gi];
			var gel = nowMs - gt.startMs;
			if (gel < 0 || gel >= gt.dur) { ghostTableList.splice(gi, 1); continue; }
			var gFrac = gel / gt.dur;
			var gSc = 1.0 - 0.12 * gFrac;
			var gw = gt.w * gSc, gh = gt.h * gSc;
			var gx = gt.x + (gt.w - gw) * 0.5;
			var gy = gt.y + (gt.h - gh) * 0.5 - 16.0 * gFrac;
			var ga = (1.0 - gFrac) * 215.0;
			pushFx(4, gt.tex, gx * 16, gy * 16, gw * 16, gh * 16, 0, 0, 4096, 4096, argb(255, 255, 255, ga), 0);
		}

		// 1. Authentic Android Curved Golden Bézier Targeting Arc + Luminous Arrowhead + Target Impact Ripple
		//    (Live-tracked to exact seat centers so arrows & ripples ALWAYS land dead-center!)
		var ringTex = AT('vfx_ring');
		for (var si = slashBeams.length - 1; si >= 0; si--) {
			var sb = slashBeams[si];
			var el = nowMs - sb.startMs;
			if (el < 0 || el > sb.dur) { slashBeams.splice(si, 1); continue; }
			var head = el / 210.0;
			if (head > 1.0) head = 1.0;
			head = 1.0 - (1.0 - head) * (1.0 - head);
			var tail = el > 260.0 ? (el - 260.0) / 340.0 : 0.0;
			if (tail > 1.0) tail = 1.0;
			var alphaF = el > 380.0 ? (1.0 - (el - 380.0) / 220.0) : 1.0;
			if (alphaF < 0.0) alphaF = 0.0;

			// Quadratic Bézier control point pulled gracefully 34% toward arena center (480, 255)
			var pA = sb.fromP ? playerCenter(sb.fromP) : { x: sb.x0, y: sb.y0 };
			var pB = sb.toP ? playerCenter(sb.toP) : { x: sb.x1, y: sb.y1 };
			var x0 = pA.x, y0 = pA.y, x2 = pB.x, y2 = pB.y;
			var midx = (x0 + x2) * 0.5, midy = (y0 + y2) * 0.5;
			var cpx = midx + (480.0 - midx) * 0.34;
			var cpy = midy + (255.0 - midy) * 0.34;

			var SEGS = 10;
			var prevX = x0, prevY = y0, headX = x0, headY = y0, prevHX = x0, prevHY = y0;
			if (head > tail + 0.01) {
				for (var s = 0; s <= SEGS; s++) {
					var u = tail + (head - tail) * (s / SEGS);
					var inv = 1.0 - u;
					var px = inv * inv * x0 + 2.0 * inv * u * cpx + u * u * x2;
					var py = inv * inv * y0 + 2.0 * inv * u * cpy + u * u * y2;
					if (s > 0) {
						var wf0 = (s - 1) / SEGS;
						var wf1 = s / SEGS;
						var ao0 = 138.0 * alphaF * wf0;
						var ao1 = 138.0 * alphaF * wf1;
						var ai0 = 250.0 * alphaF * (0.25 + 0.75 * wf0);
						var ai1 = 250.0 * alphaF * (0.25 + 0.75 * wf1);
						// Outer warm amber aura (7.2px) + inner luminous gold-white core (2.6px), normal alpha blend!
						pushFx(5, prevX * 16, prevY * 16, px * 16, py * 16, 7.2 * 16,
						       argb(255, 146, 32, ao0), argb(255, 184, 54, ao1), 0, 0, 0, 0);
						pushFx(5, prevX * 16, prevY * 16, px * 16, py * 16, 2.6 * 16,
						       argb(255, 224, 118, ai0), argb(255, 252, 224, ai1), 0, 0, 0, 0);
					}
					prevHX = prevX; prevHY = prevY;
					prevX = px; prevY = py;
					headX = px; headY = py;
				}
				// Sleek directional golden arrowhead along curve tangent at comet head
				var dx = headX - prevHX, dy = headY - prevHY;
				var dlen = Math.sqrt(dx * dx + dy * dy);
				if (dlen > 0.5) {
					var ux = dx / dlen, uy = dy / dlen;
					var nx = -uy, ny = ux;
					var ax1 = headX - ux * 11.0 + nx * 6.0;
					var ay1 = headY - uy * 11.0 + ny * 6.0;
					var ax2 = headX - ux * 11.0 - nx * 6.0;
					var ay2 = headY - uy * 11.0 - ny * 6.0;
					var aa = 248.0 * alphaF;
					pushFx(5, ax1 * 16, ay1 * 16, headX * 16, headY * 16, 2.8 * 16,
					       argb(255, 194, 62, aa * 0.7), argb(255, 252, 220, aa), 0, 0, 0, 0);
					pushFx(5, ax2 * 16, ay2 * 16, headX * 16, headY * 16, 2.8 * 16,
					       argb(255, 194, 62, aa * 0.7), argb(255, 252, 220, aa), 0, 0, 0, 0);
				}
			}
			// Target impact golden ripple (`ui/vfx_ring.png`) when beam reaches destination
			if (ringTex >= 0 && el >= 160.0 && el <= 560.0) {
				var rt = (el - 160.0) / 400.0;
				var sz = 44.0 + 78.0 * (1.0 - (1.0 - rt) * (1.0 - rt));
				var ra = (1.0 - rt) * 215.0;
				pushFx(4, ringTex, (x2 - sz * 0.5) * 16, (y2 - sz * 0.5) * 16, sz * 16, sz * 16,
				       0, 0, 4096, 4096, argb(255, 218, 108, ra), 0);
			}
		}

		// 1B. Clean Seat Hit/Elemental/Ice/Shield Tint Flash + Thunder Bolt + Frost & Armor Ripples (strictly aligned to portrait window!)
		for (var hi = hitFxList.length - 1; hi >= 0; hi--) {
			var hf = hitFxList[hi];
			var hel = nowMs - hf.startMs;
			if (hel < 0 || hel > 400) { hitFxList.splice(hi, 1); continue; }
			var pr = playerRect(hf.player);
			var isMeP = !!(g.__noname && g.__noname.game && hf.player === g.__noname.game.me);
			var pCampW = isMeP ? Math.round(pr.w * 0.181) : (stoneBoardActive ? 15 : (chessBoardActive ? 2 : Math.round(pr.w * 0.181)));
			var pBoxX = pr.x + pCampW, pBoxW = pr.w - pCampW - 2;
			var hcx = pBoxX + pBoxW * 0.5, hcy = pr.y + pr.h * 0.5;
			if (hel < 260) {
				var fa = (1.0 - hel / 260.0) * 96.0;
				var fcol = argb(232, 42, 34, fa);
				if (hf.kind === 2)      fcol = argb(255, 134, 28, fa);
				else if (hf.kind === 3) fcol = argb(118, 178, 255, fa);
				else if (hf.kind === 4) fcol = argb(72, 236, 118, fa * 0.80);
				else if (hf.kind === 5) fcol = argb(110, 206, 255, fa * 0.62);
				else if (hf.kind === 6) fcol = argb(246, 178, 52, fa * 0.65);
				else if (hf.kind === 7) fcol = argb(196, 118, 255, fa * 0.65);
				else if (hf.kind === 8) fcol = argb(110, 224, 255, fa * 0.90);
				else if (hf.kind === 9) fcol = argb(150, 214, 255, fa * 0.72);
				pushFx(6, pBoxX * 16, (pr.y + 2) * 16, pBoxW * 16, (pr.h - 4) * 16, fcol, 0, 0, 0, 0, 0, 0);
			}
			// Jagged electric lightning bolt on thunder elemental damage
			if (hf.kind === 3 && hel < 300) {
				var la = (1.0 - hel / 300.0) * 245.0;
				var lx0 = hcx + 22, ly0 = pr.y - 24;
				var lx1 = hcx - 10, ly1 = hcy - 12;
				var lx2 = hcx + 14, ly2 = hcy + 6;
				var lx3 = hcx - 14, ly3 = pr.y + pr.h - 10;
				var cGlow = argb(96, 186, 255, la * 0.68);
				var cCore = argb(232, 248, 255, la);
				pushFx(5, lx0 * 16, ly0 * 16, lx1 * 16, ly1 * 16, 6.0 * 16, cGlow, cGlow, 0, 0, 0, 0);
				pushFx(5, lx1 * 16, ly1 * 16, lx2 * 16, ly2 * 16, 6.0 * 16, cGlow, cGlow, 0, 0, 0, 0);
				pushFx(5, lx2 * 16, ly2 * 16, lx3 * 16, ly3 * 16, 6.0 * 16, cGlow, cGlow, 0, 0, 0, 0);
				pushFx(5, lx0 * 16, ly0 * 16, lx1 * 16, ly1 * 16, 2.2 * 16, cCore, cCore, 0, 0, 0, 0);
				pushFx(5, lx1 * 16, ly1 * 16, lx2 * 16, ly2 * 16, 2.2 * 16, cCore, cCore, 0, 0, 0, 0);
				pushFx(5, lx2 * 16, ly2 * 16, lx3 * 16, ly3 * 16, 2.2 * 16, cCore, cCore, 0, 0, 0, 0);
			}
			// Glacial 6-spoke ice star burst on ice elemental damage
			if (hf.kind === 8 && hel < 340) {
				var ift = hel / 340.0;
				var ia = (1.0 - ift) * 235.0;
				var ir = 14.0 + 36.0 * (1.0 - (1.0 - ift) * (1.0 - ift));
				var cIceG = argb(92, 212, 255, ia * 0.7);
				var cIceC = argb(238, 252, 255, ia);
				for (var ik = 0; ik < 6; ik++) {
					var iang = ik * 1.0472 + ift * 0.3;
					var ix1 = hcx + Math.cos(iang) * ir, iy1 = hcy + Math.sin(iang) * ir;
					pushFx(5, hcx * 16, hcy * 16, ix1 * 16, iy1 * 16, 4.0 * 16, cIceG, cIceG, 0, 0, 0, 0);
					pushFx(5, hcx * 16, hcy * 16, ix1 * 16, iy1 * 16, 1.6 * 16, cIceC, cIceC, 0, 0, 0, 0);
				}
			}
			// Hexagonal sapphire-gold shield barrier ripple on Hujia armor gain/absorption
			if (hf.kind === 9 && hel < 380) {
				var sft = hel / 380.0;
				var sa = (1.0 - sft) * 230.0;
				var sr = 18.0 + 36.0 * (1.0 - (1.0 - sft) * (1.0 - sft));
				var cSh = argb(156, 224, 255, sa);
				for (var sk = 0; sk < 6; sk++) {
					var a0 = sk * 1.0472 - 1.5708, a1 = (sk + 1) * 1.0472 - 1.5708;
					pushFx(5, (hcx + Math.cos(a0) * sr) * 16, (hcy + Math.sin(a0) * sr) * 16,
					       (hcx + Math.cos(a1) * sr) * 16, (hcy + Math.sin(a1) * sr) * 16, 3.0 * 16, cSh, cSh, 0, 0, 0, 0);
				}
			}
		}

		// 1C. Iron-Chain Elemental Conduction Arcs (jumping portrait-to-portrait across linked seats on fire/thunder damage!)
		for (var cai = conductionArcs.length - 1; cai >= 0; cai--) {
			var ca = conductionArcs[cai];
			var cel = nowMs - ca.startMs;
			if (cel < 0 || cel > ca.dur) { conductionArcs.splice(cai, 1); continue; }
			var cFrac = cel / ca.dur;
			var cA = (cFrac < 0.15 ? (cFrac / 0.15) : (1.0 - (cFrac - 0.15) / 0.85)) * 245.0;
			var p0c = playerCenter(ca.fromP), p1c = playerCenter(ca.toP);
			var colOuter = ca.isFire ? argb(255, 118, 28, cA * 0.72) : argb(92, 186, 255, cA * 0.72);
			var colInner = ca.isFire ? argb(255, 240, 170, cA) : argb(232, 250, 255, cA);
			var dxC = p1c.x - p0c.x, dyC = p1c.y - p0c.y;
			var lenC = Math.sqrt(dxC * dxC + dyC * dyC) || 1.0;
			var nxC = -dyC / lenC, nyC = dxC / lenC;
			var CSEG = 6;
			var pxC = p0c.x, pyC = p0c.y;
			for (var cs = 1; cs <= CSEG; cs++) {
				var cf = cs / CSEG;
				var jit = (cs < CSEG) ? Math.sin(nowMs * 0.045 + cs * 2.7 + cai) * (ca.isFire ? 10.0 : 15.0) : 0.0;
				var nxP = p0c.x + dxC * cf + nxC * jit;
				var nyP = p0c.y + dyC * cf + nyC * jit;
				pushFx(5, pxC * 16, pyC * 16, nxP * 16, nyP * 16, 6.2 * 16, colOuter, colOuter, 0, 0, 0, 0);
				pushFx(5, pxC * 16, pyC * 16, nxP * 16, nyP * 16, 2.2 * 16, colInner, colInner, 0, 0, 0, 0);
				pxC = nxP; pyC = nyP;
			}
		}

		// Damped Battlefield Micro-Shake (60 FPS smooth decay on heavy hits, nanman, wanjian & kills!)
		var shx = 0.0, shy = 0.0;
		if (nowMs < fxShakeUntil && fxShakeUntil > fxShakeStart) {
			var sf = 1.0 - (nowMs - fxShakeStart) / (fxShakeUntil - fxShakeStart);
			var sm = fxShakeMag * sf * sf;
			shx = Math.sin(nowMs * 0.075) * sm;
			shy = Math.cos(nowMs * 0.095) * sm * 0.75;
		}

		// 2. Native-HD 2x2 SSAA Battle VFX Spritesheets (63 full-res sheets!)
		//    Live portrait-window tracking + 3-tier center-card bottom lock + 60 FPS spring ease-out pop-in!
		for (var vi = vfxActive.length - 1; vi >= 0; vi--) {
			var v = vfxActive[vi];
			if (v.tex === -2 && v.path) {
				v.tex = loadVfsTexAsync(v.path, 0);
				if (v.tex === -2) continue;
				if (v.tex < 0) { vfxActive.splice(vi, 1); continue; }
				v.startMs = nowMs;
			}
			var vt = (nowMs - v.startMs) / v.dur;
			if (vt >= 1.0) { vfxActive.splice(vi, 1); continue; }
			if (vt < 0.0) vt = 0.0;
			var fIdx = Math.min(v.frames - 1, Math.floor(vt * v.frames));
			var cols = v.cols;
			var col = fIdx % cols;
			var row = (fIdx / cols) | 0;
			var sheetW = v.sheetW;
			var sheetH = v.sheetH;
			var u0 = Math.round(((col * v.cw + 0.5) / sheetW) * 4096);
			var v0 = Math.round(((row * v.ch + 0.5) / sheetH) * 4096);
			var u1 = Math.round((((col + 1) * v.cw - 0.5) / sheetW) * 4096);
			var v1 = Math.round((((row + 1) * v.ch - 0.5) / sheetH) * 4096);
			var vaf = vt < 0.07 ? (vt / 0.07) : (vt > 0.86 ? ((1.0 - vt) / 0.14) : 1.0);
			if (v.key === 'xianding') vaf *= 0.82;
			// Smooth 60 FPS spring pop-in on card & portrait VFX (0.86 -> 1.03 -> 1.00)
			var popSc = 1.0;
			if (!v.isGlobal && vt < 0.11) {
				var pt = vt / 0.11;
				popSc = 0.86 + 0.17 * (1.0 - (1.0 - pt) * (1.0 - pt));
			} else if (!v.isGlobal && vt < 0.18) {
				popSc = 1.03 - 0.03 * ((vt - 0.11) / 0.07);
			}
			var rw = v.w * popSc, rh = v.h * popSc;
			var drawX, drawY;
			if (v.alignBottom) {
				// 3-tier exact card match (ref -> virtual backing card -> name) — NEVER jumps onto an unrelated old card!
				var foundDc = null;
				for (var dci = 0; dci < 5; dci++) {
					var dc = discardPool[dci];
					if (dc && dc._vis && v.cardObj && dc._cardRef === v.cardObj) { foundDc = dc; break; }
				}
				if (!foundDc && v.subCards && v.subCards.length > 0) {
					for (var dci2 = 0; dci2 < 5; dci2++) {
						var dc2 = discardPool[dci2];
						if (dc2 && dc2._vis && dc2._cardRef && v.subCards.indexOf(dc2._cardRef) >= 0) { foundDc = dc2; break; }
					}
				}
				if (!foundDc && v.cardName) {
					for (var dci3 = 4; dci3 >= 0; dci3--) {
						var dc3 = discardPool[dci3];
						if (dc3 && dc3._vis && dc3._cardRef && dc3._cardRef.name === v.cardName) { foundDc = dc3; break; }
					}
				}
				if (foundDc) {
					v.lockedDc = foundDc;
					v.cx = foundDc._x + 38;
					v.cy = foundDc._y + 106;
				} else if (v.lockedDc && v.lockedDc._vis) {
					v.cx = v.lockedDc._x + 38;
					v.cy = v.lockedDc._y + 106;
				}
				drawX = v.cx - rw * 0.5 - ((v.ox || 0) * rw / v.cw) + shx * 0.35;
				drawY = v.cy - ((v.ybot || (v.ch * 0.85)) / v.ch) * rh + shy * 0.35;
			} else {
				var lpos = v.player ? playerCenter(v.player) : { x: v.cx, y: v.cy };
				var sMul = v.isGlobal ? 1.0 : 0.4;
				drawX = lpos.x - rw * 0.5 - ((v.ox || 0) * rw / v.cw) + shx * sMul;
				drawY = lpos.y - rh * 0.5 - ((v.oy || 0) * rh / v.ch) + shy * sMul;
			}
			pushFx(4, v.tex, drawX * 16, drawY * 16, rw * 16, rh * 16,
			       u0, v0, u1, v1, argb(255, 255, 255, vaf * 255.0), 0);
		}

		// 2A. 60 FPS Native Elemental Particle System (embers, lightning sparks, frost shards, peach petals, gold dust, venom)
		for (var pi = vfxParticles.length - 1; pi >= 0; pi--) {
			var ptc = vfxParticles[pi];
			var pel = nowMs - ptc.startMs;
			if (pel < 0 || pel > ptc.dur) { vfxParticles.splice(pi, 1); continue; }
			var pSec = pel * 0.001;
			var pFrac = pel / ptc.dur;
			var pA = (pFrac < 0.14 ? (pFrac / 0.14) : (1.0 - (pFrac - 0.14) / 0.86)) * 235.0;
			var px0 = ptc.x + ptc.vx * pSec;
			var py0 = ptc.y + ptc.vy * pSec + 0.5 * ptc.grav * pSec * pSec;
			var pvx = ptc.vx * 0.032, pvy = (ptc.vy + ptc.grav * pSec) * 0.032;
			var pSz = ptc.sz * (1.0 - pFrac * 0.45);
			var pCol = argb(255, 224, 118, pA);
			if (ptc.theme === 'fire')         pCol = argb(255, 148 + ((pi * 23) & 63), 38, pA);
			else if (ptc.theme === 'thunder') pCol = argb(145, 222, 255, pA);
			else if (ptc.theme === 'ice')     pCol = argb(188, 244, 255, pA);
			else if (ptc.theme === 'water')   pCol = argb(96, 218, 255, pA);
			else if (ptc.theme === 'petal')   pCol = argb(255, 178, 206, pA);
			else if (ptc.theme === 'venom')   pCol = argb(118, 246, 108, pA);
			else if (ptc.theme === 'blood')   pCol = argb(242, 68, 56, pA);
			// Sleek directional glowing streak particle (zero extra texture binds!)
			pushFx(5, (px0 - pvx) * 16, (py0 - pvy) * 16, (px0 + pvx) * 16, (py0 + pvy) * 16,
			       pSz * 16, argb(255, 255, 255, pA * 0.45), pCol, 0, 0, 0, 0);
		}

		// 2B. Stone Mode Plan A: 10 Faceted Hexagonal Sapphire Mana Crystals (`cx=322 + i*28, cy=301`, zero texture cost!)
		if (stoneBoardActive) {
			for (var sgi = 0; sgi < 10; sgi++) {
				var gcx = 322 + sgi * 28, gcy = 301;
				if (sgi < stoneManaRem) {
					drawHexGem(gcx, gcy, 7.6, 0xffb8ecff | 0, 0xff26a6fc | 0, 0xd896e4ff | 0);
				} else if (sgi < stoneManaMax) {
					drawHexGem(gcx, gcy, 7.4, 0xd4487ab0 | 0, 0xdc18304e | 0, 0);
				} else {
					drawHexGem(gcx, gcy, 7.0, 0x7a4e5662 | 0, 0x9812161e | 0, 0);
				}
			}
		}

		// 3. Directional 4-way Speech Bubble Pointer Tail (`kind 8` solid triangles: outer gold bevel + inner seamless obsidian fill!)
		if (chatBubbleObj._vis) {
			var dirC = chatBubbleObj.dir || 'down';
			var txC = chatBubbleObj.tipX, tyC = chatBubbleObj.tipY;
			var colRim  = 0xdccaa058 | 0;
			var colFill = 0xf21c1610 | 0;
			if (dirC === 'up') {
				pushFx(8, (txC - 7) * 16, (tyC + 1) * 16, (txC + 7) * 16, (tyC + 1) * 16, txC * 16, (tyC - 8) * 16, colRim, 0, 0, 0, 0);
				pushFx(8, (txC - 5.5) * 16, (tyC + 2) * 16, (txC + 5.5) * 16, (tyC + 2) * 16, txC * 16, (tyC - 6.2) * 16, colFill, 0, 0, 0, 0);
			} else if (dirC === 'down') {
				pushFx(8, (txC - 7) * 16, (tyC - 1) * 16, (txC + 7) * 16, (tyC - 1) * 16, txC * 16, (tyC + 8) * 16, colRim, 0, 0, 0, 0);
				pushFx(8, (txC - 5.5) * 16, (tyC - 2) * 16, (txC + 5.5) * 16, (tyC - 2) * 16, txC * 16, (tyC + 6.2) * 16, colFill, 0, 0, 0, 0);
			} else if (dirC === 'left') {
				pushFx(8, (txC + 1) * 16, (tyC - 7) * 16, (txC + 1) * 16, (tyC + 7) * 16, (txC - 8) * 16, tyC * 16, colRim, 0, 0, 0, 0);
				pushFx(8, (txC + 2) * 16, (tyC - 5.5) * 16, (txC + 2) * 16, (tyC + 5.5) * 16, (txC - 6.2) * 16, tyC * 16, colFill, 0, 0, 0, 0);
			} else if (dirC === 'right') {
				pushFx(8, (txC - 1) * 16, (tyC - 7) * 16, (txC - 1) * 16, (tyC + 7) * 16, (txC + 8) * 16, tyC * 16, colRim, 0, 0, 0, 0);
				pushFx(8, (txC - 2) * 16, (tyC - 5.5) * 16, (txC - 2) * 16, (tyC + 5.5) * 16, (txC + 6.2) * 16, tyC * 16, colFill, 0, 0, 0, 0);
			}
		}

		__nn.fx_commit(_fxIdx / 12);
	}

	// ============================================================================
	// 15. Main Per-Frame Driver & Test Inspection API
	// ============================================================================
	if (mainMenuOpen) refreshMainMenu();
	B.flush();

	// Incremental idle-frame Core 1 pre-decoder (linear=1! Pre-warms Zhanhuo + top cards + battle/equip VFX -> 0ms Core 0 stalls!)
	var PREFETCH_ASSET_QUEUE = [
		'assets/vfx/fx_zhanhuo_fireball.png', 'assets/vfx/fx_zhanhuo_embers.png', 'assets/vfx/fx_zhanhuo_arrows.png',
		'js/ico_peek_eye.png',
		'image/card_ty/sha.png', 'image/card_ty/shan.png', 'image/card_ty/tao.png', 'image/card_ty/jiu.png',
		'image/card_ty/wuxie.png', 'image/card_ty/huosha.png', 'image/card_ty/leisha.png',
		'image/card_ty/guohe.png', 'image/card_ty/shunshou.png', 'image/card_ty/wuzhong.png',
		'image/card_ty/juedou.png', 'image/card_ty/nanman.png', 'image/card_ty/wanjian.png',
		'image/card_ty/tiesuo.png', 'image/card_ty/lebu.png', 'image/card_ty/bingliang.png',
		'image/card_ty/huogong.png', 'image/card_ty/taoyuan.png', 'image/card_ty/wugu.png',
		'vfx:jineng', 'vfx:shouji', 'vfx:hongsha', 'vfx:heisha', 'vfx:shan', 'vfx:tao', 'vfx:jiu',
		'vfx:huosha', 'vfx:leisha', 'vfx:bingsha', 'vfx:wuxie', 'vfx:guohe', 'vfx:shunshou',
		'vfx:tiesuo', 'vfx:huogong', 'vfx:nanman', 'vfx:wanjian', 'vfx:juedou', 'vfx:jisha', 'vfx:xianding',
		'vfx:lebu', 'vfx:bingliang', 'vfx:shandian', 'vfx:panding', 'vfx:taoyuan', 'vfx:wugu',
		'vfx:bagua', 'vfx:renwang', 'vfx:zhuge', 'vfx:qinglong', 'vfx:hanbing', 'vfx:guanshi',
		'vfx:cixiong', 'vfx:qilingong', 'vfx:zhangba', 'vfx:baiyinshizi', 'vfx:tengjiafy', 'vfx:tengjiars'
	];
	var _vfxPrefetchIdx = 0;
	var _vfxPrefetchTick = 0;
	function tickVfxPrefetch() {
		if (_vfxPrefetchIdx >= PREFETCH_ASSET_QUEUE.length || typeof __nn.tex_prefetch !== 'function') return;
		if (menuOpen || inspectOpen || cardInspectOpen || logOpen || pileOpen || overOpen) return;
		if ((++_vfxPrefetchTick & 3) !== 0) return;
		var item = PREFETCH_ASSET_QUEUE[_vfxPrefetchIdx++];
		if (item.indexOf('vfx:') === 0) {
			if (activeVfxLevel <= 0) return;
			var spec = VFX_SPECS[item.slice(4)];
			if (spec && spec.path) __nn.tex_prefetch(spec.path, 1, 0);
		} else {
			__nn.tex_prefetch(item, 1, 0);
		}
	}

	function pollImeResult() {
		if (!imeTarget || typeof __nn.ime_poll !== 'function') return;
		var res = __nn.ime_poll();
		if (!res || res.status === 0 || res.status === 1) return;
		var tgt = imeTarget;
		imeTarget = '';
		if (res.status === 2 && typeof res.text === 'string') {
			var txt = res.text.trim();
			var nn = g.__noname;
			if (tgt === 'connect_ip' && txt) {
				if (nn && nn.ui && nn.ui.ipnode) nn.ui.ipnode.textContent = txt;
				writeCfg({ last_ip: txt });
				setText(connectAddrT, txt);
			} else if (tgt === 'connect_nick' && txt) {
				writeCfg({ connect_nickname: txt });
				if (nn && nn.lib && nn.lib.config) nn.lib.config.connect_nickname = txt;
				setText(connectNickT, '昵称: ' + txt.slice(0, 10));
			}
			_hudDirty = true;
		}
	}

	var _lastFrameErrMs = -9999;
	g.__nnFrame = function () {
		var nowMs = __nn.now();
		if (g.__nnRunTimers) g.__nnRunTimers();
		if (g.__nnRunRAF) g.__nnRunRAF(nowMs);
		pollImeResult();
		handleInput();
		try {
			syncFromNoname(nowMs);
		} catch (e) {
			if (nowMs - _lastFrameErrMs > 2000) {
				_lastFrameErrMs = nowMs;
				__nn.log('[UI sync error] ' + (e && e.stack ? e.stack : String(e)));
			}
		}
		tickVfxPrefetch();
		tickMascot(nowMs, mainMenuOpen || isAnyModalOpen() || chessBoardActive || stoneBoardActive || connectLobbyActive || brawlLobbyActive);
		tickDynamicSkins(nowMs);
		if (!g.__nnBootReady) {
			var nnB = g.__noname;
			if (mainMenuOpen || brawlLobbyActive || connectLobbyActive || activeDlgCount > 0 ||
			    (nnB && nnB.game && Array.isArray(nnB.game.players) && nnB.game.players.length > 0) ||
			    (nnB && nnB.ui && ((nnB.ui.chesswidth | 0) > 0 || nnB.ui.dialog))) {
				g.__nnBootReady = true;
			}
		}
		B.flush();
		emitFxOverlay(nowMs);
	};

	g.__nnUiState = function () {
		return {
			mainMenuOpen: mainMenuOpen,
			mainMenuMode: (ALL_MODES[mainMenuFocus] && ALL_MODES[mainMenuFocus].id) || 'identity',
			mainMenuSubLabel: getSubModeLabel((ALL_MODES[mainMenuFocus] && ALL_MODES[mainMenuFocus].id) || 'identity'),
			systemBarOpen: systemBarOpen,
			menuOpen: menuOpen,
			menuTab: menuTab,
			menuSideIdx: menuSideIdx,
			activeThemeId: activeThemeId,
			activeBgFile: activeBgFile,
			activeMascotId: activeMascotId,
			activeVfxLevel: activeVfxLevel,
			activeHpStyle: activeHpStyle,
			activeCardbackStyle: activeCardbackStyle,
			themeStyle: activeThemeId,
			bgFile: activeBgFile,
			hpStyle: activeHpStyle,
			cardbackStyle: activeCardbackStyle,
			inspectOpen: inspectOpen,
			inspectPlayerIdx: inspectPlayerIdx,
			inspectCharId: inspectCharId,
			logOpen: logOpen,
			logScrollOff: logScrollOff,
			logTotalEntries: logTotalEntries,
			pileOpen: pileOpen,
			pileTab: pileTab,
			allyHandOpen: allyHandOpen,
			wuxieVis: !!modeWuxieObj._vis,
			modeCtxVis: !!modeCtxObj._vis,
			modeCtxAction: modeCtxObj.action || '',
			cardTipOpen: cardTipOpen,
			handOffset: handOffset,
			flySpawnTotal: flySpawnTotal,
			flashSpawnTotal: flashSpawnTotal,
			dlgGroupFilter: dlgGroupFilter,
			dlgFilterActive: dlgFilterActive,
			dlgY: dlgOverlayObj._y,
			dlgH: dlgOverlayObj._h,
			dlgSettingVis: !!dlgSettingObj._vis,
			dlgSettingY: dlgSettingObj._y,
			chessBoardActive: chessBoardActive,
			chessCursorIdx: chessCursorIdx,
			stoneBoardActive: stoneBoardActive,
			stoneCursorRow: stoneCursorRow,
			stoneCursorCol: stoneCursorCol,
			battleZone: battleZone,
			connectLobbyActive: connectLobbyActive,
			brawlLobbyActive: brawlLobbyActive,
			brawlCount: _brawlList.length,
			brawlPage: brawlPage,
			orderingCount: _orderingCount,
			guesses: seatGuessedId
		};
	};

	g.__nnTriggerVfxShowcase = function () {
		var nn = g.__noname;
		if (!nn || !nn.game) return;
		var game = nn.game;
		var me = game.me;
		var opp = (game.players && game.players.length > 2) ? game.players[2] : (game.players && game.players[1]);
		if (me) triggerSkillCutIn(me, (me.getSkills && me.getSkills(null, false, false)[0]) || 'wusheng', nn.get, nn.lib);
		if (me && opp) {
			spawnSlashBeam(me, opp);
			if (slashBeams.length > 0) slashBeams[slashBeams.length - 1].startMs = __nn.now() - 220;
			var oc = playerCenter(opp);
			spawnSpineVfx('huosha', 480, 246, 1.0, null);
			spawnSpineVfx('shouji', oc.x, oc.y, 1.0, opp);
			spawnHitFx(opp, 2);
			spawnSeatFlash(opp, 'glow_red');
			spawnCallout(opp, '-2', 0, 0xffffa03c, 'hp_low', '火');
			spawnCallout(me, '+1', 0, 0xff68ff9a, 'hp_high', '');
		}
	};

	__nn.log('vita_noname_ui: Ten-Year Anniversary x Shousha Left-Hand (ui_atlas+273 TenYear cards+Mascot+Spine VFX) 960x544 projector mounted');
})(globalThis);
