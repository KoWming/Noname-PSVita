// vita_preload.js -- Official Noname /preload.js hook for PS Vita (Scheme A).
// Installs VitaFileSystemAdapter over C11 Overlay VFS (override/ > data/ > .pak > app0:).
import { FileSystem, FileSystemError, FileSystemErrorCode, installLegacyFileSystemAPI } from "@/library/fs";
import pathApi from "path-browserify-esm";

function normalizeVfsPath(p) {
	if (typeof p !== "string" || p.includes("\0")) {
		throw new FileSystemError(FileSystemErrorCode.InvalidPath, String(p), {
			detail: "Path must be a string without null bytes",
		});
	}
	let s = p.replace(/\\/g, "/");
	if (s.startsWith("app://noname/")) s = s.slice(13);
	else if (s.startsWith("app0:/")) s = s.slice(6);
	else if (s.startsWith("app0:")) s = s.slice(5);
	while (s.startsWith("./")) s = s.slice(2);
	while (s.startsWith("/")) s = s.slice(1);
	return s;
}

class VitaFileHandle {
	constructor(adapter, path, readable, writable, append) {
		this.adapter = adapter;
		this.path = path;
		this.readable = readable;
		this.writable = writable;
		this.append = append;
		this.closed = false;
	}
	assertOpen() {
		if (this.closed) {
			throw new FileSystemError(FileSystemErrorCode.IoError, this.path, { detail: "File handle is closed" });
		}
	}
	assertWritable() {
		this.assertOpen();
		if (!this.writable) {
			throw new FileSystemError(FileSystemErrorCode.IoError, this.path, { detail: "File is not open for writing" });
		}
	}
	async readAll() {
		this.assertOpen();
		if (!this.readable) {
			throw new FileSystemError(FileSystemErrorCode.IoError, this.path, { detail: "File is not open for reading" });
		}
		return this.adapter.read(this.path);
	}
	async write(data) {
		this.assertWritable();
		if (!(data instanceof Uint8Array)) {
			throw new FileSystemError(FileSystemErrorCode.IoError, this.path, { detail: "write data must be Uint8Array" });
		}
		if (!this.append) {
			await this.adapter.write(this.path, data);
			return;
		}
		const prev = await this.adapter.read(this.path);
		const merged = new Uint8Array(prev.length + data.length);
		merged.set(prev);
		merged.set(data, prev.length);
		await this.adapter.write(this.path, merged);
	}
	async stat() {
		this.assertOpen();
		const info = await this.adapter.stat(this.path);
		if (info === null) {
			throw new FileSystemError(FileSystemErrorCode.NotFound, this.path, { detail: "File does not exist" });
		}
		return info;
	}
	async truncate(size = 0) {
		this.assertWritable();
		const cur = await this.adapter.read(this.path);
		if (cur.length === size) return;
		const resized = new Uint8Array(size);
		resized.set(cur.subarray(0, size));
		await this.adapter.write(this.path, resized);
	}
	async close() {
		this.closed = true;
	}
}

class VitaFileSystemAdapter {
	async open(path, options = {}) {
		const norm = normalizeVfsPath(path);
		const append = options.append === true;
		const writable = options.write === true || append;
		const readable = options.read ?? !writable;
		const info = await this.stat(norm);
		if (options.createNew && info !== null) {
			throw new FileSystemError(FileSystemErrorCode.AlreadyExists, norm, { detail: "Path already exists" });
		}
		if (info !== null && info.type !== "file") {
			throw new FileSystemError(FileSystemErrorCode.NotFile, norm, { detail: "Path is not a file" });
		}
		if (info === null) {
			if (!options.create && !options.createNew) {
				throw new FileSystemError(FileSystemErrorCode.NotFound, norm, { detail: "File does not exist" });
			}
			await this.write(norm, new Uint8Array(0));
		} else if (options.truncate) {
			await this.write(norm, new Uint8Array(0));
		}
		return new VitaFileHandle(this, norm, readable, writable, append);
	}
	async read(path) {
		const norm = normalizeVfsPath(path);
		const ab = __nn.vfs_read_bytes(norm);
		if (ab === null) {
			throw new FileSystemError(FileSystemErrorCode.NotFound, norm, { detail: "File not found in VFS" });
		}
		return new Uint8Array(ab);
	}
	async write(path, data) {
		const norm = normalizeVfsPath(path);
		if (!(data instanceof Uint8Array)) {
			throw new FileSystemError(FileSystemErrorCode.IoError, norm, { detail: "write data must be Uint8Array" });
		}
		if (!__nn.vfs_write_bytes(norm, data)) {
			throw new FileSystemError(FileSystemErrorCode.IoError, norm, { detail: "Failed to write file" });
		}
	}
	async stat(path) {
		const norm = normalizeVfsPath(path);
		const st = __nn.vfs_stat(norm);
		if (st === 1) return { type: "file" };
		if (st === 2) return { type: "directory" };
		return null;
	}
	async list(path) {
		const norm = normalizeVfsPath(path);
		const items = __nn.vfs_list(norm);
		return Array.isArray(items) ? items : [];
	}
	async createDir(path) {
		const norm = normalizeVfsPath(path);
		if (!norm || norm === ".") return;
		if (!__nn.vfs_mkdir(norm)) {
			throw new FileSystemError(FileSystemErrorCode.IoError, norm, { detail: "Failed to create directory" });
		}
	}
	async remove(path, options = {}) {
		const norm = normalizeVfsPath(path);
		if (!norm) return;
		if (options && options.recursive) {
			const info = await this.stat(norm);
			if (info === null) return;
			if (info.type === "directory") {
				const entries = await this.list(norm);
				for (let i = 0; i < entries.length; i++) {
					const ent = entries[i];
					if (ent && ent.name) await this.remove(norm + "/" + ent.name, options);
				}
			}
		}
		if (!__nn.vfs_remove(norm)) {
			throw new FileSystemError(FileSystemErrorCode.NotFound, norm, { detail: "Failed to remove path" });
		}
	}
}

export default async function vitaPreload({ lib, game, get, _status, ui, ai }) {
	lib.path = pathApi;
	lib.device = "android"; // Enables Noname mobile landscape + touch fast paths natively
	const adpt = new VitaFileSystemAdapter();
	const fs = new FileSystem(adpt);
	lib.fs = fs;
	installLegacyFileSystemAPI(game, fs);

	// Expose live Noname namespaces for Scheme A 960x544 PocketJS UI projector
	globalThis.__noname = { lib, game, get, _status, ui, ai };

	// Discover any optional external character DLC packs mounted via ux0:data/noname/packs[_ext]/dlc_char_<pack>.pak
	const extraDlcChars = [];
	try {
		const paks = typeof __nn.mounted_paks === "function" ? __nn.mounted_paks() : [];
		for (let i = 0; i < paks.length; i++) {
			const m = /^dlc_char_([a-zA-Z0-9_]+)\.pak$/.exec(String(paks[i]));
			if (m && __nn.vfs_exists("character/" + m[1] + "/index.js")) {
				if (extraDlcChars.indexOf(m[1]) < 0) extraDlcChars.push(m[1]);
			}
		}
	} catch (e) {}

	// Seed PS Vita optimal defaults into IndexedDB config store on first boot
	if (!localStorage.getItem("gplv3_noname_alerted")) {
		localStorage.setItem("gplv3_noname_alerted", "true");
	}
	let activeCfg = null;
	if (!__nn.vfs_exists("saves/idb_config.json")) {
		const defaultChars = ["standard", "shenhua", "refresh", "yijiang", "extra", "sp"];
		for (let i = 0; i < extraDlcChars.length; i++) {
			if (defaultChars.indexOf(extraDlcChars[i]) < 0) defaultChars.push(extraDlcChars[i]);
		}
		activeCfg = {
			mode: "identity",
			layout: "mobile",
			theme: "simple",
			hp_style: "glass",
			cardback_style: "liusha",
			splash_style: "style1",
			phonelayout: true,
			touchscreen: true,
			popequip: false,
			low_performance: true,
			log_highlight: false,
			compatible: false,
			video: "0",
			show_splash: "off",
			new_tutorial: true,
			version: "1.11.7",
			cards: ["standard", "extra", "sp", "guozhan"],
			characters: defaultChars,
			_seenDlcChars: extraDlcChars.slice(),
			vita_bg: "ol_bg.jpg",
			vita_mascot: "zhenji",
			vita_vfx: 2,
			background_music: "music_default.mp3",
			plays: [],
			extensions: [],
			duration: 200,
			game_speed: "vfast",
			sort: "type_sort",
			character_dialog_tool: "all",
			showMax_character_number: "0",
			player_number_mode_config_identity: "8",
			identity_mode_mode_config_identity: "normal",
			player_number_mode_config_guozhan: "8",
			guozhan_mode_mode_config_guozhan: "normal",
			choice_num_mode_config_guozhan: "7",
			onlyguozhan_mode_config_guozhan: true,
			versus_mode_mode_config_versus: "two",
			single_mode_mode_config_single: "normal",
			single_control_mode_config_single: false,
			doudizhu_mode_mode_config_doudizhu: "normal",
			chess_mode_mode_config_chess: "combat",
			battle_number_mode_config_stone: "1",
			tafang_difficulty_mode_config_tafang: "2",
		};
		if (__nn.vfs_exists("saves/vita_prefs.json")) {
			try {
				const rawVp0 = __nn.vfs_read_text("saves/vita_prefs.json");
				const vp0 = rawVp0 ? JSON.parse(rawVp0) : null;
				if (vp0 && typeof vp0 === "object") {
					for (const vk0 of Object.keys(vp0)) {
						if (vp0[vk0] !== undefined) activeCfg[vk0] = vp0[vk0];
					}
				}
			} catch (e) {}
		}
		const defJson = JSON.stringify(activeCfg);
		if (typeof __nn.vfs_write_text === "function") __nn.vfs_write_text("saves/idb_config.json", defJson);
		else __nn.vfs_write_bytes("saves/idb_config.json", new TextEncoder().encode(defJson));
		if (typeof globalThis.__nnClearIdbCache === "function") globalThis.__nnClearIdbCache("config");
		if (typeof globalThis.__nnInvalidateCfgCache === "function") globalThis.__nnInvalidateCfgCache();
	} else {
		// Ensure PS Vita critical boot invariants & newly added defaults / DLC packs exist in saved configs.
		// Always heal `show_splash: "off"` & `new_tutorial: true` so upstream Vue #splash never hangs boot!
		try {
			const raw = __nn.vfs_read_text("saves/idb_config.json");
			const cfg = raw ? JSON.parse(raw) : {};
			let changed = false;
			if (__nn.vfs_exists("saves/vita_prefs.json")) {
				try {
					const rawVp = __nn.vfs_read_text("saves/vita_prefs.json");
					const vp = rawVp ? JSON.parse(rawVp) : null;
					if (vp && typeof vp === "object") {
						for (const vk of Object.keys(vp)) {
							if (vp[vk] !== undefined && JSON.stringify(cfg[vk]) !== JSON.stringify(vp[vk])) {
								cfg[vk] = vp[vk];
								changed = true;
							}
						}
					}
				} catch (e) {}
			}
			const needed = {
				mode: "identity",
				layout: "mobile",
				theme: "simple",
				hp_style: "glass",
				cardback_style: "liusha",
				splash_style: "style1",
				phonelayout: true,
				touchscreen: true,
				popequip: false,
				low_performance: true,
				compatible: false,
				video: "0",
				version: "1.11.7",
				vita_bg: "ol_bg.jpg",
				vita_mascot: "zhenji",
				vita_vfx: 2,
				background_music: "music_default.mp3",
				duration: 200,
				game_speed: "vfast",
				sort: "type_sort",
				character_dialog_tool: "all",
				showMax_character_number: "0",
				player_number_mode_config_identity: "8",
				identity_mode_mode_config_identity: "normal",
				player_number_mode_config_guozhan: "8",
				guozhan_mode_mode_config_guozhan: "normal",
				choice_num_mode_config_guozhan: "7",
				onlyguozhan_mode_config_guozhan: true,
				versus_mode_mode_config_versus: "two",
				single_mode_mode_config_single: "normal",
				single_control_mode_config_single: false,
				doudizhu_mode_mode_config_doudizhu: "normal",
				chess_mode_mode_config_chess: "combat",
				battle_number_mode_config_stone: "1",
				tafang_difficulty_mode_config_tafang: "2",
			};
			for (const k of Object.keys(needed)) {
				if (cfg[k] === undefined) { cfg[k] = needed[k]; changed = true; }
			}
			if (cfg.show_splash !== "off") { cfg.show_splash = "off"; changed = true; }
			if (cfg.new_tutorial !== true) { cfg.new_tutorial = true; changed = true; }
			if (cfg.popequip !== false) { cfg.popequip = false; changed = true; }
			if (cfg.compatible !== false) { cfg.compatible = false; changed = true; }
			if (cfg.video !== "0") { cfg.video = "0"; changed = true; }
			if (cfg.character_dialog_tool !== "all") { cfg.character_dialog_tool = "all"; changed = true; }
			if (cfg.showMax_character_number !== "0") { cfg.showMax_character_number = "0"; changed = true; }
			if (!Array.isArray(cfg.characters) || cfg.characters.length === 0) {
				cfg.characters = ["standard", "shenhua", "refresh", "yijiang", "extra", "sp"];
				changed = true;
			}
			if (!Array.isArray(cfg.cards) || cfg.cards.length === 0) {
				cfg.cards = ["standard", "extra", "sp", "guozhan"];
				changed = true;
			}
			if (extraDlcChars.length > 0 && Array.isArray(cfg.characters)) {
				if (!Array.isArray(cfg._seenDlcChars)) cfg._seenDlcChars = [];
				for (let di = 0; di < extraDlcChars.length; di++) {
					const dp = extraDlcChars[di];
					if (cfg._seenDlcChars.indexOf(dp) < 0) {
						cfg._seenDlcChars.push(dp);
						if (cfg.characters.indexOf(dp) < 0) cfg.characters.push(dp);
						changed = true;
					}
				}
			}
			activeCfg = cfg;
			if (changed) {
				const updJson = JSON.stringify(cfg);
				if (typeof __nn.vfs_write_text === "function") __nn.vfs_write_text("saves/idb_config.json", updJson);
				else __nn.vfs_write_bytes("saves/idb_config.json", new TextEncoder().encode(updJson));
				if (typeof globalThis.__nnClearIdbCache === "function") globalThis.__nnClearIdbCache("config");
				if (typeof globalThis.__nnInvalidateCfgCache === "function") globalThis.__nnInvalidateCfgCache();
			}
		} catch (e) {
			activeCfg = {};
		}
	}

	// Load user-enabled character & card packs plus each enabled pack's direct skill-hub dependencies
	// (mirrors upstream `loading.ts:144`: disabled dependency packs still register `lib.skill`/`lib.translate`
	// WITHOUT adding their heroes to `lib.character` or `自由选将`, while avoiding loading all 26 packs / 15 MiB!).
	// Fixes cross-pack skill breakage such as 左慈 `huashen` (`shenhua` -> `refresh.rehuashen`),
	// 旧袁术 `ol_yuanshu` (`old` -> `sp.wangzun`/`tongji`), 标公孙瓒/李典/甘夫人 (`standard` -> `refresh`/`sp`), etc.
	const enabledCharSet = new Set(
		Array.isArray(activeCfg && activeCfg.characters) && activeCfg.characters.length > 0
			? activeCfg.characters
			: ["standard", "shenhua", "refresh", "yijiang", "extra", "sp"]
	);
	const CHAR_PACK_SKILL_DEPS = {
		standard: ["refresh", "sp"],
		shenhua:  ["refresh", "sp"],
		refresh:  ["shenhua", "yijiang", "sp"],
		yijiang:  ["refresh"],
		extra:    ["refresh"],
		sp:       ["refresh", "shenhua"],
		old:      ["sp", "yijiang", "shenhua", "refresh"],
		mobile:   ["refresh", "shenhua", "yijiang", "sp"],
		onlyOL:   ["refresh", "shenhua", "yijiang", "sp"],
		sb:       ["refresh", "shenhua"],
		tw:       ["refresh", "shenhua", "yijiang", "sp"],
		sp2:      ["refresh", "shenhua", "sp", "yijiang"],
		jsrg:     ["refresh", "sp"],
		clan:     ["refresh"],
		huicui:   ["sp", "yijiang"],
		newjiang: ["shenhua"],
		sixiang:  ["sp", "yijiang"],
		xianding: ["refresh", "shenhua", "sp"],
		offline:  ["refresh", "shenhua", "yijiang", "sp"],
		bingshi:  ["shenhua"],
		sxrm:     ["yijiang"],
		collab:   ["refresh", "sp", "extra"],
		diy:      ["refresh", "shenhua", "yijiang", "sp"],
		key:      ["sp"],
	};
	const loadCharSet = new Set(enabledCharSet);
	loadCharSet.add("standard");
	for (const pk of enabledCharSet) {
		const deps = CHAR_PACK_SKILL_DEPS[pk];
		if (deps) {
			for (let di = 0; di < deps.length; di++) loadCharSet.add(deps[di]);
		}
	}
	const enabledCardSet = new Set(
		Array.isArray(activeCfg && activeCfg.cards) && activeCfg.cards.length > 0
			? activeCfg.cards
			: ["standard", "extra", "sp", "guozhan"]
	);
	enabledCardSet.add("standard");
	enabledCardSet.add("extra");

	let rawPkg;
	Object.defineProperty(window, "noname_package", {
		configurable: true,
		enumerable: true,
		get() {
			return rawPkg;
		},
		set(pkg) {
			if (pkg && typeof pkg === "object") {
				if (pkg.card) {
					const keptCards = {};
					for (const k of Object.keys(pkg.card)) {
						if (enabledCardSet.has(k) && __nn.vfs_exists(`card/${k}.js`)) keptCards[k] = pkg.card[k];
					}
					pkg.card = keptCards;
				}
				if (pkg.character) {
					const keptChars = {};
					for (const k of Object.keys(pkg.character)) {
						if (loadCharSet.has(k) && (__nn.vfs_exists(`character/${k}/index.js`) || __nn.vfs_exists(`character/${k}.js`))) {
							keptChars[k] = pkg.character[k];
						}
					}
					pkg.character = keptChars;
				}
				if (pkg.mode) {
					const keptModes = {};
					for (const k of Object.keys(pkg.mode)) {
						if (__nn.vfs_exists(`mode/${k}.js`) || __nn.vfs_exists(`mode/${k}/index.js`)) {
							keptModes[k] = pkg.mode[k];
						}
					}
					pkg.mode = keptModes;
				}
				if (pkg.play) {
					const keptPlays = {};
					for (const k of Object.keys(pkg.play)) {
						if (__nn.vfs_exists(`play/${k}.js`)) keptPlays[k] = pkg.play[k];
					}
					pkg.play = keptPlays;
				}
			}
			rawPkg = pkg;
		},
	});

	// Guarantee ALL 12 modes' default `lib.mode[m].config[item].init` values (e.g. `choice_zhu/zhong/fan/nei`,
	// `change_card`, etc.) resolve immediately from frame 1 even before `lib.onfree` runs delayed `startMenu.js`!
	if (get && typeof get.config === "function") {
		const origGetConfig = get.config;
		get.config = function (item, mode) {
			const val = origGetConfig.apply(this, arguments);
			if (val !== undefined) return val;
			const m = mode || (lib && lib.config && lib.config.mode);
			const cfgDef = m && lib && lib.mode && lib.mode[m] && lib.mode[m].config && lib.mode[m].config[item];
			if (cfgDef && cfgDef.init !== undefined) return cfgDef.init;
			if (item === "free_choose") return true;
			return val;
		};
	}

	// Guard `get.numStr` & `ui.create.buttons` against unloaded optional DLC character IDs (e.g. mode/boss.js hardcoded key/ol神将 list!)
	if (get && typeof get.numStr === "function") {
		const origNumStr = get.numStr;
		get.numStr = function (num, method) {
			if (num === undefined || num === null) return "";
			return origNumStr.call(this, num, method);
		};
	}
	if (ui && ui.create && typeof ui.create.buttons === "function") {
		const origButtons = ui.create.buttons;
		ui.create.buttons = function (list, type, position, noclick, zoom) {
			if (type === "character" && Array.isArray(list) && lib && lib.character) {
				list = list.filter(function (id) { return typeof id === "string" && !!lib.character[id]; });
			}
			return origButtons.call(this, list, type, position, noclick, zoom);
		};
	}
	if (game && typeof game.createCard === "function") {
		const origCreateCard = game.createCard;
		game.createCard = function (name, suit, number, nature, coding) {
			const cname = (typeof name === "string") ? name : (name && typeof name === "object" ? name.name : "");
			const addedTmp = !!(cname && lib && lib.card && !lib.card[cname]);
			if (addedTmp) {
				lib.card[cname] = { type: "basic", fullskin: true };
			}
			try {
				return origCreateCard.apply(this, arguments);
			} finally {
				if (addedTmp && lib && lib.card) delete lib.card[cname];
			}
		};
	}
	/* Guard cross-pack skill calls when optional packs (`xianding`/`jsrg`/`clan`/`tw`/`sp2`/`yingbian`) are unloaded:
	 * 1) Provide exact upstream fallback helpers for `xunshi.isXunshi`, `jsrgzhenglve.isFirst`,
	 *    `clanmuyin.isMax`, `dcfuxue.isUse`, and `jsrgjuxia.countSkill` on both `get.info(...)` and `lib.skill[k]`
	 *    (non-destructively via `lib.arenaReady`) so `sp`/`onlyOL`/`sb`/`tw` skills never throw `TypeError`!
	 * 2) Exclude cross-pack-only characters whose skills are ALL unloaded so no match ever spawns a blank hero!
	 * 3) Safely guard `filterTrigger` and `Player.prototype.hasWuxie` against any other unloaded cross-pack reference. */
	const crossPackHelperFallbacks = {
		xunshi: {
			isXunshi(card) {
				const info = card && lib && lib.card && lib.card[card.name];
				if (!info || (info.type !== "trick" && info.type !== "delay")) return false;
				if (info.notarget) return false;
				if (info.selectTarget !== undefined) {
					if (Array.isArray(info.selectTarget)) {
						if (info.selectTarget[0] < 0) return !info.toself;
						return info.selectTarget[0] !== 1 || info.selectTarget[1] !== 1;
					}
					if (info.selectTarget < 0) return !info.toself;
					return info.selectTarget !== 1;
				}
				return false;
			},
		},
		jsrgzhenglve: {
			isFirst(player) {
				const isSeat1 = target => {
					if (game.hasPlayer(cur => cur.getSeatNum() > 0)) return target.getSeatNum() == 1;
					return target == _status.roundStart;
				};
				return game
					.filterPlayer(target => {
						switch (get.mode()) {
							case "identity": return target.isZhu;
							case "guozhan": return get.is.jun(target);
							case "versus":
								if (["three", "four", "guandu"].includes(_status.mode)) return target.identity == "zhu";
								return isSeat1(target);
							case "doudizhu":
							case "boss": return target.identity == "zhu";
							default: return isSeat1(target);
						}
					})
					.includes(player);
			},
		},
		clanmuyin: {
			isMax(player) {
				const num = player.getHandcardLimit();
				return !game.hasPlayer(current => current != player && current.getHandcardLimit() > num);
			},
		},
		dcfuxue: {
			isUse(event) {
				if (!event || event.name !== "cardsDiscard") return false;
				const evtx = event.getParent && event.getParent();
				if (!evtx || evtx.name !== "orderingDiscard") return false;
				const relatedEvent = evtx.relatedEvent || (evtx.getParent && evtx.getParent());
				return !!(relatedEvent && (relatedEvent.name === "phaseJudge" || relatedEvent.name === "useCard"));
			},
		},
		jsrgjuxia: {
			countSkill(player) {
				if (!player || typeof player.getSkills !== "function") return 0;
				return player.getSkills(null, false, false).filter(skill => {
					const info = get.info(skill);
					return !!(info && !info.charlotte && !info._nnHelperStub);
				}).length;
			},
		},
		rehuashen: {
			banned: ["lisu", "sp_xiahoudun", "xushao", "jsrg_xushao", "zhoutai", "old_zhoutai", "shixie", "xin_zhoutai", "dc_shixie", "old_shixie"],
			bannedType: ["Charlotte", "主公技", "觉醒技", "限定技", "隐匿技", "使命技"],
			drawCharacter(player, list) {
				if (!player || !Array.isArray(list) || !list.length) return;
				game.broadcastAll(
					function (p, lst) {
						if (p && p.isUnderControl && p.isUnderControl(true)) {
							const cards = [];
							for (let i = 0; i < lst.length; i++) {
								const cardname = "huashen_card_" + lst[i];
								lib.card[cardname] = { fullimage: true, image: "character:" + lst[i] };
								lib.translate[cardname] = get.rawName2(lst[i]);
								cards.push(game.createCard(cardname, "", ""));
							}
							p.$draw(cards, "nobroadcast");
						}
					},
					player,
					list
				);
			},
			$createButton(item, type, position, noclick, node) {
				node = ui.create.buttonPresets.character(item, "character", position, noclick);
				const info = lib.character && lib.character[item];
				const bannedType = (lib.skill.rehuashen && lib.skill.rehuashen.bannedType) || ["Charlotte", "主公技", "觉醒技", "限定技", "隐匿技", "使命技"];
				const skList = info && (Array.isArray(info[3]) ? info[3] : info.skills);
				const skills = Array.isArray(skList)
					? skList.filter(skill => !get.skillCategoriesOf(skill, get.player()).some(t => bannedType.includes(t)))
					: [];
				if (skills.length) {
					const skillstr = skills.map(i => `[${get.translation(i)}]`).join("<br>");
					const grp = info && (info[1] || info.group || "qun");
					const skillnode = ui.create.caption(`<div class="text" data-nature=${get.groupnature(grp, "raw")}m style="font-family: ${lib.config.name_font || "xinwei"},xinwei">${skillstr}</div>`, node);
					skillnode.style.left = "2px";
					skillnode.style.bottom = "2px";
				}
				return node;
			},
		},
	};
	if (get && typeof get.info === "function") {
		get.info = function (item, current) {
			if (typeof item === "string") {
				const info = lib.skill[item];
				if (info !== undefined && typeof info === "object") {
					const fb = crossPackHelperFallbacks[item];
					if (fb === undefined) return info;
					for (const fk in fb) {
						if (typeof fb[fk] === "function" ? typeof info[fk] !== "function" : info[fk] === undefined) {
							return Object.assign({}, fb, info);
						}
					}
					return info;
				}
				const fb = crossPackHelperFallbacks[item];
				if (fb !== undefined) return Object.assign({ _nnHelperStub: true }, fb);
				return {};
			}
			if (item && typeof item === "object") {
				const name = current !== false ? get.name(item, current) : item.name;
				return lib.card[name];
			}
			if (typeof item === "symbol") {
				const info = lib.skill[item];
				return info !== undefined ? info : {};
			}
			return undefined;
		};
	}
	if (lib && Array.isArray(lib.arenaReady)) {
		lib.arenaReady.push(function () {
			if (!lib || !lib.skill) return;
			for (const sk in crossPackHelperFallbacks) {
				if (!lib.skill[sk]) {
					lib.skill[sk] = Object.assign({ _nnHelperStub: true }, crossPackHelperFallbacks[sk]);
				}
			}
		});
	}
	if (lib && lib.filter && typeof lib.filter.characterDisabled === "function") {
		const origCharDisabled = lib.filter.characterDisabled;
		lib.filter.characterDisabled = function (name, libCharacter) {
			if (origCharDisabled.apply(this, arguments)) return true;
			const ch = (libCharacter || (lib && lib.character))?.[name];
			if (ch && lib && lib.skill) {
				const sks = Array.isArray(ch.skills) ? ch.skills : (Array.isArray(ch[3]) ? ch[3] : null);
				if (sks && sks.length > 0) {
					let anyLoaded = false;
					for (let i = 0; i < sks.length; i++) {
						const si = lib.skill[sks[i]];
						if (si && !si._nnHelperStub) { anyLoaded = true; break; }
					}
					if (!anyLoaded) return true;
				}
			}
			return false;
		};
	}
	if (lib && lib.element && lib.element.Player && lib.element.Player.prototype && typeof lib.element.Player.prototype.hasWuxie === "function") {
		const origHasWuxie = lib.element.Player.prototype.hasWuxie;
		lib.element.Player.prototype.hasWuxie = function (event, num) {
			try {
				return origHasWuxie.call(this, event, num);
			} catch (e) {
				return false;
			}
		};
	}
	if (lib && lib.filter && typeof lib.filter.filterTrigger === "function") {
		const origFilterTrigger = lib.filter.filterTrigger;
		lib.filter.filterTrigger = function (content, player, skill, indexedData) {
			try {
				return origFilterTrigger.call(this, content, player, skill, indexedData);
			} catch (e) {
				return false;
			}
		};
	}

	/* Zero-DOM AI skill-bar stubs + no-op dead HTML card CSS layout + bounded battle log:
	 * PocketJS renders the entire UI natively; upstream HTML `ui.create.skills` during AI turns
	 * and `ui.updateh/hl/c/j/jm` only waste CPU and QuickJS GC on invisible DOM elements! */
	if (ui && ui.create) {
		["skills", "skills2", "skills3"].forEach(function (skKey) {
			const origFn = ui.create[skKey];
			if (typeof origFn !== "function") return;
			ui.create[skKey] = function (list) {
				if (_status && _status.event && typeof _status.event.isMine === "function" && !_status.event.isMine()) {
					if (ui[skKey] && typeof ui[skKey].close === "function") ui[skKey].close();
					delete ui[skKey];
					if (!list || !list.length) return;
					const stub = {
						skills: list,
						childNodes: [],
						style: { display: "none" },
						close: function () { if (ui[skKey] === stub) delete ui[skKey]; },
					};
					ui[skKey] = stub;
					return stub;
				}
				return origFn.call(this, list);
			};
		});
	}
	if (ui) {
		ui.updateh = function () {};
		ui.updatehl = function () {};
		ui.updatec = function () {};
		ui.updatej = function () {};
		ui.updatejm = function () {};
	}
	if (game && typeof game.log === "function") {
		const origGameLog = game.log;
		game.log = function () {
			const r = origGameLog.apply(this, arguments);
			if (ui && ui.sidebar && ui.sidebar.childNodes && ui.sidebar.childNodes.length > 90) {
				ui.sidebar.childNodes.length = 80;
			}
			if (ui && ui.arenalog && ui.arenalog.childNodes && ui.arenalog.childNodes.length > 40) {
				ui.arenalog.childNodes.length = 30;
			}
			return r;
		};
	}
	if (game && typeof game.logv === "function") {
		const origGameLogv = game.logv;
		game.logv = function () {
			const r = origGameLogv.apply(this, arguments);
			if (ui && ui.historybar && ui.historybar.childNodes && ui.historybar.childNodes.length > 48) {
				ui.historybar.childNodes.length = 40;
			}
			return r;
		};
	}

	/* Fast-path `ui.create.div` replacing upstream's O(N^2) char-by-char `node.className += str[i]` loop! */
	if (ui && ui.create && typeof ui.create.div === "function") {
		const origCreateDiv = ui.create.div;
		ui.create.div = function () {
			const argc = arguments.length;
			/* Ultra-hot 90% case: ui.create.div('.foo', parentDiv) or ui.create.div('.foo') */
			if (argc >= 1 && argc <= 2 && typeof arguments[0] === "string") {
				const s0 = arguments[0];
				const p0 = argc === 2 ? arguments[1] : null;
				if (!p0 || (typeof p0 === "object" && p0.nodeType === 1 && p0.tagName === "DIV")) {
					const node = document.createElement("div");
					if (s0.length > 0) {
						if (s0.charCodeAt(0) === 46 && s0.indexOf(".", 1) < 0 && s0.indexOf("#", 1) < 0) {
							node._rawClassName = s0.slice(1);
						} else {
							let cls = "";
							for (let i = 0; i < s0.length; i++) {
								const ch = s0.charCodeAt(i);
								if (ch === 46 || ch === 35) {
									let j = i + 1;
									while (j < s0.length) {
										const c2 = s0.charCodeAt(j);
										if (c2 === 46 || c2 === 35) break;
										j++;
									}
									const tok = s0.slice(i + 1, j);
									if (ch === 46) cls = cls ? (cls + " " + tok) : tok;
									else node.id += tok;
									i = j - 1;
								}
							}
							if (cls) node._rawClassName = cls;
						}
					}
					if (p0) {
						p0.childNodes.push(node);
						node.parentNode = p0;
					}
					return node;
				}
			}
			return origCreateDiv.apply(this, arguments);
		};
	}

	/* Suppress dead 500ms post-boot upstream HTML menu DOM storm (~3,500 hidden DOM nodes never shown on PS Vita!)
	 * while preserving connectMenu=true for online room creation. */
	if (ui && ui.create && typeof ui.create.menu === "function") {
		const origCreateMenu = ui.create.menu;
		ui.create.menu = function (connectMenu) {
			if (connectMenu) return origCreateMenu.apply(this, arguments);
			if (!ui.menuContainer) {
				ui.menuContainer = ui.create.div("#menu-container.hidden");
				ui.menuContainer.show = function () {};
				ui.menuContainer.hide = function () {};
			}
			if (!ui.updateCharacterPackMenu) ui.updateCharacterPackMenu = [];
			if (!ui.updateCardPackMenu) ui.updateCardPackMenu = [];
			return ui.menuContainer;
		};
	}

	/* Lazy + Cached + Lightweight `ui.create.characterDialog` for PS Vita:
	 * Upstream builds 509-2,700+ multi-node HTML DOM character buttons eagerly inside `lib.onfree` AND
	 * synchronously rebuilds all of them on EVERY click of 随机/主公/忠臣/反贼/内奸 (~1,279ms / 1 FPS on Vita3K!).
	 * Because PocketJS renders `自由选将` natively directly from `dialog.buttons[i].link`, we return an
	 * O(1) lazy dialog shell (0.05ms) cached across identity/seat resets, and materialize lightweight real
	 * `lib.element.Button` nodes (~3-12ms) strictly on demand when `自由选将` is actually opened! */
	if (ui && ui.create && typeof ui.create.characterDialog === "function") {
		const origCreateCharDialog = ui.create.characterDialog;
		let _lazyCharDlgCache = null;
		let _lazyCharDlgKey = "";
		function _getCharCapt(str) {
			let capt = str.indexOf("_") === -1 ? str[0] : str[str.lastIndexOf("_") + 1];
			capt = (capt || "").toLowerCase();
			return /[a-z]/i.test(capt) ? capt : "自定义";
		}
		ui.create.characterDialog = function () {
			let filter, str, noclick, thisiscard, seperate, onlypack, heightset, characterx;
			for (let i = 0; i < arguments.length; i++) {
				const a = arguments[i];
				if (a === "thisiscard") thisiscard = true;
				else if (a === "heightset") heightset = true;
				else if (a === "characterx") characterx = true;
				else if (typeof a === "string" && a.startsWith("onlypack:")) onlypack = a.slice(9);
				else if (typeof a === "object" && a && typeof a.seperate === "function") seperate = a.seperate;
				else if (typeof a === "string" && a !== "expandall") str = a;
				else if (typeof a === "function") filter = a;
				else if (typeof a === "boolean") noclick = a;
			}
			if (thisiscard || seperate) {
				return origCreateCharDialog.apply(this, arguments);
			}
			const canCache = !filter && !onlypack && !str && !noclick && !characterx;
			let cacheKey = "";
			if (canCache) {
				const curM = (lib && lib.config && lib.config.mode) || "";
				const cPacks = (lib && lib.config && Array.isArray(lib.config.characters)) ? lib.config.characters.join(",") : "";
				const banLen = (lib && lib.config && Array.isArray(lib.config.banned)) ? lib.config.banned.length : 0;
				const chN = (lib && lib.character) ? Object.keys(lib.character).length : 0;
				cacheKey = `${curM}|${cPacks}|${banLen}|${chN}|${heightset ? 1 : 0}`;
				if (_lazyCharDlgCache && _lazyCharDlgKey === cacheKey) {
					if (_lazyCharDlgCache.parentNode && typeof _lazyCharDlgCache.close === "function") {
						try { _lazyCharDlgCache.close(); } catch (e) {}
					}
					if (_lazyCharDlgCache._nnMaterialized && Array.isArray(_lazyCharDlgCache.buttons)) {
						const bArr = _lazyCharDlgCache.buttons;
						for (let bi = 0; bi < bArr.length; bi++) {
							const b = bArr[bi];
							if (b && b._classArr) {
								b._classArr = ["button", "character"];
								b._rawClassName = undefined;
							}
						}
					}
					return _lazyCharDlgCache;
				}
			}

			const shell = ui.create.dialog("hidden");
			shell.classList.add("noupdate");
			shell.classList.add("scroll1");
			shell.classList.add("scroll2");
			shell.classList.add("scroll3");
			if (heightset) {
				shell.style.height = ((game.layout === "long2" || game.layout === "nova") ? 430 : 400) + "px";
				shell._scrollset = true;
			}
			if (str) shell.add(str);
			shell.getCurrentCapt = function () { return null; };
			shell._nnMaterialized = false;

			function materialize() {
				if (shell._nnMaterialized) return;
				shell._nnMaterialized = true;
				const list = [];
				const curMode = get.mode();
				const banned = (lib.config && Array.isArray(lib.config.banned)) ? lib.config.banned : [];
				const banSet = banned.length > 0 ? new Set(banned) : null;
				for (const id in lib.character) {
					const ch = lib.character[id];
					if (!ch) continue;
					if (ch[4]) {
						if (ch.isMinskin) continue;
						if (ch.isBoss || ch.isHiddenBoss) {
							if (lib.config.mode === "boss") continue;
							if (!ch.isBossAllowed) continue;
						}
						if (ch.isHiddenInStoneMode) continue;
						if (ch.isUnseen) continue;
					}
					if (banSet && banSet.has(id)) continue;
					if (lib.characterFilter && lib.characterFilter[id] && !lib.characterFilter[id](curMode)) continue;
					if (filter && filter(id)) continue;
					list.push(id);
				}
				if (lib.sort && typeof lib.sort.character === "function") {
					list.sort(lib.sort.character);
				}
				const buttonsDiv = ui.create.div(".buttons", shell.content);
				const ButtonProto = (lib.element && lib.element.Button) ? lib.element.Button.prototype : HTMLDivElement.prototype;
				const evName = (lib.config && lib.config.touchscreen) ? "touchend" : "click";
				const clickFn = ui.click && ui.click.button;
				const bType = characterx ? "characterx" : "character";
				const btns = new Array(list.length);
				for (let idx = 0; idx < list.length; idx++) {
					const cid = list[idx];
					const btn = Object.create(ButtonProto);
					btn.nodeType = 1;
					btn.tagName = "DIV";
					btn.nodeName = "DIV";
					btn.id = "";
					btn.childNodes = [];
					btn.parentNode = buttonsDiv;
					btn.ownerDocument = document;
					btn._classArr = noclick ? ["button", "character", "noclick"] : ["button", "character"];
					btn._classList = null;
					btn._dataset = null;
					btn._style = null;
					btn._attrs = null;
					btn._rawClassName = undefined;
					btn.scrollTop = 0;
					btn.scrollLeft = 0;
					btn.tabIndex = -1;
					btn.link = cid;
					btn._link = cid;
					btn.group = lib.character[cid][1];
					btn.capt = _getCharCapt(cid);
					btn.buttonid = get.id();
					btn._args = [cid, bType, buttonsDiv, noclick, btn];
					if (!noclick && clickFn) {
						const lMap = Object.create(null);
						lMap[evName] = [{ fn: clickFn, once: false }];
						btn._listeners = lMap;
					} else {
						btn._listeners = null;
					}
					buttonsDiv.childNodes.push(btn);
					btns[idx] = btn;
				}
				Object.defineProperty(shell, "buttons", {
					value: btns,
					writable: true,
					enumerable: true,
					configurable: true,
				});
			}

			Object.defineProperty(shell, "buttons", {
				get() {
					materialize();
					return shell.buttons;
				},
				set(v) {
					shell._nnMaterialized = true;
					Object.defineProperty(shell, "buttons", {
						value: v,
						writable: true,
						enumerable: true,
						configurable: true,
					});
				},
				enumerable: true,
				configurable: true,
			});
			const origOpen = shell.open;
			if (typeof origOpen === "function") {
				shell.open = function () {
					if (!shell._nnMaterialized) materialize();
					return origOpen.apply(this, arguments);
				};
			}
			if (canCache) {
				_lazyCharDlgCache = shell;
				_lazyCharDlgKey = cacheKey;
			}
			return shell;
		};
	}

	/* Time-sliced `ui.create.cardsAsync()` for PS Vita (4.5ms budget/frame):
	 * Builds the 207-card pile incrementally during Choose-Character idle frames without EVER dropping a frame,
	 * and transparently finishes any remaining cards synchronously if `get.cards()` / `get.bottomCards()` hits
	 * `_status.waitingForCards` early! */
	if (ui && ui.create && typeof ui.create.cards === "function" && typeof ui.create.cardsAsync === "function") {
		const origCreateCards = ui.create.cards;
		let _cardsSliceJob = null;

		function _finishCardsSliceJob(job) {
			if (!job || job.done) return;
			job.done = true;
			_cardsSliceJob = null;
			delete _status.waitingForCards;
			lib.inpile.sort(lib.sort.card);
			const natures = Array.from(lib.nature.keys());
			lib.inpile_nature.sort(function (a, b) {
				return natures.indexOf(a) - natures.indexOf(b);
			});
			for (const k in _status.cardtag) {
				if (!_status.cardtag[k].length) delete _status.cardtag[k];
			}
			game.broadcastAll(
				function (num, pile, top, cardtag, inpile2) {
					if (ui.cardPileNumber) ui.cardPileNumber.innerHTML = "0轮 剩余牌: " + num;
					lib.inpile = pile;
					_status.pileTop = top;
					_status.cardtag = cardtag;
					lib.inpile_nature = inpile2;
				},
				ui.cardPile.childNodes.length,
				lib.inpile,
				ui.cardPile.firstChild,
				_status.cardtag,
				lib.inpile_nature
			);
		}

		function _runCardsSlice(job, budgetMs) {
			if (!job || job.done) return;
			const list = lib.card.list;
			const t0 = typeof __nn.wall_ms === "function" ? __nn.wall_ms() : Date.now();
			const banSrc = !_status.connectMode ? lib.config.bannedcards : lib.configOL.bannedcards;
			while (job.idx < list.length) {
				const ent = list[job.idx++];
				const cname = ent[2];
				if (lib.card[cname]) {
					if (!ent._replaced) {
						if (banSrc && banSrc.includes(cname)) continue;
						if (game.bannedcards && game.bannedcards.includes(cname)) continue;
					}
					lib.inpile.add(cname);
					if (cname === "sha" && ent[3]) lib.inpile_nature.add(ent[3]);
					ui.create.card(ui.cardPile).init(ent);
				}
				if (budgetMs > 0 && (job.idx & 3) === 0) {
					const now = typeof __nn.wall_ms === "function" ? __nn.wall_ms() : Date.now();
					if ((now - t0) >= budgetMs) break;
				}
			}
			if (job.idx >= list.length) {
				_finishCardsSliceJob(job);
			} else if (budgetMs > 0) {
				setTimeout(function () {
					_runCardsSlice(job, budgetMs);
				}, 16);
			}
		}

		ui.create.cards = function (ordered) {
			if (_cardsSliceJob && !_cardsSliceJob.done) {
				_runCardsSlice(_cardsSliceJob, 0);
				return;
			}
			return origCreateCards.apply(this, arguments);
		};

		ui.create.cardsAsync = function () {
			const args = Array.from(arguments);
			if (lib.onfree) {
				_status.waitingForCards = args;
				lib.onfree.push(function () {
					if (!_status.waitingForCards) return;
					let ordered = _status.waitingForCards[0];
					if (_status.brawl) {
						if (_status.brawl.cardPile) lib.card.list = _status.brawl.cardPile(lib.card.list);
						if (_status.brawl.orderedPile) ordered = true;
					}
					if (!ordered) lib.card.list.randomSort();
					const job = { idx: 0, done: false };
					_cardsSliceJob = job;
					_runCardsSlice(job, 4.5);
				});
			} else {
				ui.create.cards.apply(ui.create, args);
			}
		};
	}

	/* =========================================================================
	 * Vita QuickJS Battle Hot-Path Accelerators (100% rule-faithful, 0 quality loss)
	 * Eliminates generator/closure/Object.keys/Reflect.get churn inside:
	 *   game.expandSkills, game.filterSkills, get.skillsFromEquips,
	 *   Player.prototype.{getVCards,getCards,countCards,getSkills,hasSkill,
	 *                     hasSkillTag,getModableSkills},
	 *   game.checkMod, GameEvent.prototype.trigger.
	 * ========================================================================= */
	(function installBattleHotPathAccelerators() {
		const hasOwn = Object.prototype.hasOwnProperty;
		function hasAnyKey(obj) {
			if (!obj) return false;
			for (const _k in obj) return true;
			return false;
		}
		function hasCls(el, cls) {
			const arr = el._classArr;
			if (arr) return arr.indexOf(cls) !== -1;
			const raw = el._rawClassName;
			if (raw !== undefined) {
				if (!raw) return false;
				if (raw === cls) return true;
				return (" " + raw + " ").indexOf(" " + cls + " ") !== -1;
			}
			return !!(el.classList && el.classList.contains(cls));
		}

		/* 1. Fast game.filterSkills (zero Object.keys allocation when disabledSkills is empty) */
		if (game && typeof game.filterSkills === "function") {
			game.filterSkills = function (skills, player, exclude) {
				const ds = player.disabledSkills;
				const hasDis = hasAnyKey(ds);
				const sb = player.storage && player.storage.skill_blocker;
				const hasBlk = !!(sb && sb.length);
				if (!hasDis && !hasBlk) return skills.slice();
				const out = [];
				for (let i = 0; i < skills.length; i++) {
					const s = skills[i];
					if (hasDis && hasOwn.call(ds, s)) continue;
					if (hasBlk && !(exclude && exclude.indexOf(s) !== -1) && get.is.blocked(s, player)) continue;
					out.push(s);
				}
				return out;
			};
		}

		/* 2. Fast game.expandSkills (zero closures, zero .reduce()/.filter()/temp arrays) */
		if (game && typeof game.expandSkills === "function") {
			game.expandSkills = function (skills, subSkill) {
				const len = skills.length;
				const libSkill = lib.skill;
				for (let i = 0; i < len; i++) {
					const cur = skills[i];
					const info = libSkill[cur];
					if (!info) continue;
					const grp = info.group;
					if (grp) {
						if (typeof grp === "string") {
							if (libSkill[grp] && skills.indexOf(grp) === -1) skills.push(grp);
						} else if (Array.isArray(grp)) {
							for (let j = 0; j < grp.length; j++) {
								const g = grp[j];
								if (libSkill[g] && skills.indexOf(g) === -1) skills.push(g);
							}
						}
					}
					if (subSkill && info.subSkill) {
						const subs = info.subSkill;
						for (const sk in subs) {
							const full = cur + "_" + sk;
							if (libSkill[full] && skills.indexOf(full) === -1) skills.push(full);
						}
					}
				}
				return skills;
			};
		}

		/* 3. Fast get.skillsFromEquips (zero .reduce() when equips empty/present) */
		if (get && typeof get.skillsFromEquips === "function") {
			get.skillsFromEquips = function (cards) {
				if (!cards || !cards.length) return [];
				const out = [];
				const libCard = lib.card;
				for (let i = 0; i < cards.length; i++) {
					const card = cards[i];
					let sk = Array.isArray(card.skills) ? card.skills : null;
					if (!sk) {
						const cinfo = libCard[card.name];
						sk = cinfo && cinfo.skills;
					}
					if (sk) {
						for (let j = 0; j < sk.length; j++) {
							const s = sk[j];
							if (out.indexOf(s) === -1) out.push(s);
						}
					}
				}
				return out;
			};
		}

		/* Lazy index over lib.skill.global for O(1) mod/tag lookup */
		let _gLen = -1, _gFirst = null, _gLast = null;
		let _gModAll = [];
		let _gModsByName = Object.create(null);
		let _gTagsByName = Object.create(null);
		function syncGlobalIdx() {
			const gl = lib.skill && lib.skill.global;
			const n = gl ? gl.length : 0;
			const f = n > 0 ? gl[0] : null;
			const l = n > 0 ? gl[n - 1] : null;
			if (n === _gLen && f === _gFirst && l === _gLast) return;
			_gLen = n; _gFirst = f; _gLast = l;
			_gModAll = [];
			_gModsByName = Object.create(null);
			_gTagsByName = Object.create(null);
			if (!n) return;
			const expanded = gl.slice();
			game.expandSkills(expanded);
			const libSkill = lib.skill;
			for (let i = 0; i < expanded.length; i++) {
				const s = expanded[i];
				const info = libSkill[s];
				if (!info) continue;
				if (info.mod) {
					_gModAll.push(s);
					for (const mk in info.mod) {
						let arr = _gModsByName[mk];
						if (!arr) { arr = []; _gModsByName[mk] = arr; }
						arr.push(s);
					}
				}
				if (info.ai) {
					for (const tk in info.ai) {
						if (tk === "skillTagFilter") continue;
						let arr = _gTagsByName[tk];
						if (!arr) { arr = []; _gTagsByName[tk] = arr; }
						arr.push(s);
					}
				}
			}
		}

		const P = lib && lib.element && lib.element.Player && lib.element.Player.prototype;
		if (P) {
			/* 4. Fast Player#getVCards (eliminates ES6 generator on "e"/"h"/"j") */
			if (typeof P.getVCards === "function") {
				const origGetVCards = P.getVCards;
				P.getVCards = function (arg1, arg2) {
					if (arg2 === undefined) {
						const vm = this.vcardsMap;
						if (!vm) return [];
						if (arg1 === "e") return vm.equips ? vm.equips.slice() : [];
						if (arg1 === "h" || typeof arg1 !== "string") return vm.handcards ? vm.handcards.slice() : [];
						if (arg1 === "j") return vm.judges ? vm.judges.slice() : [];
					} else if (typeof arg2 === "function") {
						const vm = this.vcardsMap;
						if (arg1 === "e") {
							const eq = vm && vm.equips;
							if (!eq || !eq.length) return [];
							const out = [];
							for (let i = 0; i < eq.length; i++) if (arg2(eq[i])) out.push(eq[i]);
							return out;
						}
						if (arg1 === "h" || typeof arg1 !== "string") {
							const hc = vm && vm.handcards;
							if (!hc || !hc.length) return [];
							const out = [];
							for (let i = 0; i < hc.length; i++) if (arg2(hc[i])) out.push(hc[i]);
							return out;
						}
					}
					return origGetVCards.call(this, arg1, arg2);
				};
			}

			/* 5. Fast Player#getCards & Player#countCards (eliminates nested ES6 generators!) */
			function collectOrCountCards(player, position, filter, countOnly) {
				const pos = typeof position === "string" ? position : "h";
				const ft = filter === undefined ? 0 : (typeof filter === "function" ? 1 : (typeof filter === "string" ? 2 : 3));
				if (ft === 3) return null; /* fallback to upstream for object/array filters */
				let hasH = false, hasS = false, hasE = false, hasJ = false, hasX = false;
				for (let i = 0; i < pos.length; i++) {
					const ch = pos.charCodeAt(i);
					if (ch === 104) hasH = true;       /* 'h' */
					else if (ch === 115) hasS = true;  /* 's' */
					else if (ch === 101) hasE = true;  /* 'e' */
					else if (ch === 106) hasJ = true;  /* 'j' */
					else if (ch === 120) hasX = true;  /* 'x' */
				}
				const out = countOnly ? null : [];
				let cnt = 0;
				const needGlows = hasH !== hasS;
				let handDone = false, eqDone = false, jDone = false, xDone = false;
				const nodes = player.node;
				if (!nodes) return countOnly ? 0 : [];
				for (let pi = 0; pi < pos.length; pi++) {
					const ch = pos.charCodeAt(pi);
					if (ch === 104 || ch === 115) {
						if (handDone) continue;
						handDone = true;
						for (let hPass = 0; hPass < 2; hPass++) {
							const hc = hPass === 0 ? nodes.handcards1 : nodes.handcards2;
							const cn = hc && hc.childNodes;
							if (!cn) continue;
							for (let i = 0; i < cn.length; i++) {
								const c = cn[i];
								if (hasCls(c, "removing")) continue;
								if (needGlows) {
									const g = hasCls(c, "glows");
									if (hasH ? g : !g) continue;
								}
								if (ft === 1) { if (!filter(c)) continue; }
								else if (ft === 2) { if (get.name(c) != filter) continue; }
								if (countOnly) cnt++; else out.push(c);
							}
						}
					} else if (ch === 101) {
						if (eqDone) continue;
						eqDone = true;
						const cn = nodes.equips && nodes.equips.childNodes;
						if (!cn) continue;
						for (let i = 0; i < cn.length; i++) {
							const c = cn[i];
							if (hasCls(c, "removing") || hasCls(c, "feichu") || hasCls(c, "emptyequip")) continue;
							if (ft === 1) { if (!filter(c)) continue; }
							else if (ft === 2) { if (get.name(c) != filter) continue; }
							if (countOnly) cnt++; else out.push(c);
						}
					} else if (ch === 106) {
						if (jDone) continue;
						jDone = true;
						const cn = nodes.judges && nodes.judges.childNodes;
						if (!cn) continue;
						for (let i = 0; i < cn.length; i++) {
							const c = cn[i];
							if (hasCls(c, "removing") || hasCls(c, "feichu")) continue;
							if (ft === 1) { if (!filter(c)) continue; }
							else if (ft === 2) { if ((c.viewAs || get.name(c)) != filter) continue; }
							if (countOnly) cnt++; else out.push(c);
						}
					} else if (ch === 120) {
						if (xDone) continue;
						xDone = true;
						const cn = nodes.expansions && nodes.expansions.childNodes;
						if (!cn) continue;
						for (let i = 0; i < cn.length; i++) {
							const c = cn[i];
							if (hasCls(c, "removing")) continue;
							if (ft === 1) { if (!filter(c)) continue; }
							else if (ft === 2) { if (get.name(c) != filter) continue; }
							if (countOnly) cnt++; else out.push(c);
						}
					}
				}
				return countOnly ? cnt : out;
			}
			if (typeof P.getCards === "function") {
				const origGetCards = P.getCards;
				P.getCards = function (position, filter) {
					const r = collectOrCountCards(this, position, filter, false);
					return r !== null ? r : origGetCards.call(this, position, filter);
				};
			}
			if (typeof P.countCards === "function") {
				const origCountCards = P.countCards;
				P.countCards = function (position, filter) {
					const r = collectOrCountCards(this, position, filter, true);
					return r !== null ? r : origCountCards.call(this, position, filter);
				};
			}

			/* 6. Fast Player#getSkills (zero getVCards generator, zero addArray O(N^2), inline filterSkills) */
			if (typeof P.getSkills === "function") {
				P.getSkills = function (skillMode, includeEquipSkills, applySkillFilter) {
					const libCard = lib.card;
					let es = null;
					if (includeEquipSkills !== false) {
						const eq = this.vcardsMap && this.vcardsMap.equips;
						if (eq && eq.length) {
							es = [];
							for (let i = 0; i < eq.length; i++) {
								const c = eq[i];
								let sk = Array.isArray(c.skills) ? c.skills : null;
								if (!sk) {
									const ci = libCard[c.name];
									sk = ci && ci.skills;
								}
								if (sk) {
									for (let j = 0; j < sk.length; j++) {
										if (es.indexOf(sk[j]) === -1) es.push(sk[j]);
									}
								}
							}
						}
						if (skillMode === "e") return es || [];
					}
					const skills = this.skills.slice();
					const add = this.additionalSkills;
					if (add) {
						for (const source in add) {
							const a = add[source];
							if (Array.isArray(a) && (skillMode || source.indexOf("hidden:") !== 0)) {
								for (let i = 0; i < a.length; i++) {
									const s = a[i];
									if (s && skills.indexOf(s) === -1) skills.push(s);
								}
							} else if (a && typeof a === "string") {
								if (skills.indexOf(a) === -1) skills.push(a);
							}
						}
					}
					const ts = this.tempSkills;
					if (ts) {
						for (const s in ts) {
							if (skills.indexOf(s) === -1) skills.push(s);
						}
					}
					if (skillMode && this.hiddenSkills && this.hiddenSkills.length) {
						const hs = this.hiddenSkills;
						for (let i = 0; i < hs.length; i++) {
							if (skills.indexOf(hs[i]) === -1) skills.push(hs[i]);
						}
					}
					if ((skillMode === false || skillMode === "invisible") && this.invisibleSkills && this.invisibleSkills.length) {
						const is = this.invisibleSkills;
						for (let i = 0; i < is.length; i++) {
							if (skills.indexOf(is[i]) === -1) skills.push(is[i]);
						}
					}
					if (es) {
						for (let i = 0; i < es.length; i++) {
							if (skills.indexOf(es[i]) === -1) skills.push(es[i]);
						}
					}
					const forb = this.forbiddenSkills;
					if (forb) {
						for (const s in forb) {
							const idx = skills.indexOf(s);
							if (idx !== -1) skills.splice(idx, 1);
						}
					}
					if (applySkillFilter !== false) {
						const ds = this.disabledSkills;
						const hasDis = hasAnyKey(ds);
						const sb = this.storage && this.storage.skill_blocker;
						const hasBlk = !!(sb && sb.length);
						if (hasDis || hasBlk) {
							let w = 0;
							for (let i = 0; i < skills.length; i++) {
								const s = skills[i];
								if (hasDis && hasOwn.call(ds, s)) continue;
								if (hasBlk && !(es && es.indexOf(s) !== -1) && get.is.blocked(s, this)) continue;
								skills[w++] = s;
							}
							skills.length = w;
						}
					}
					return skills;
				};
			}

			/* Helper: check if raw skill `cand` equals `target` or expands to `target` via `.group` */
			function skillMatches(cand, target, libSkill) {
				if (cand === target) return true;
				const info = libSkill[cand];
				if (!info) return false;
				const grp = info.group;
				if (!grp) return false;
				if (typeof grp === "string") return grp === target && !!libSkill[target];
				if (Array.isArray(grp)) return grp.indexOf(target) !== -1 && !!libSkill[target];
				return false;
			}

			/* 7. Zero-allocation fast Player#hasSkill (30x faster on 95%+ negative queries!) */
			if (typeof P.hasSkill === "function") {
				P.hasSkill = function (skill, arg2, arg3, arg4) {
					if (skill === "counttrigger") return true;
					const libSkill = lib.skill;
					const libCard = lib.card;
					let found = false;
					if (arg2 === "e" && arg3 !== false) {
						const eq = this.vcardsMap && this.vcardsMap.equips;
						if (!eq || !eq.length) return false;
						for (let i = 0; i < eq.length && !found; i++) {
							const c = eq[i];
							let sk = Array.isArray(c.skills) ? c.skills : (libCard[c.name] && libCard[c.name].skills);
							if (sk) {
								for (let j = 0; j < sk.length; j++) {
									if (skillMatches(sk[j], skill, libSkill)) { found = true; break; }
								}
							}
						}
						return found;
					}
					const base = this.skills;
					for (let i = 0; i < base.length; i++) {
						if (skillMatches(base[i], skill, libSkill)) { found = true; break; }
					}
					if (!found && arg3 !== false) {
						const eq = this.vcardsMap && this.vcardsMap.equips;
						if (eq && eq.length) {
							for (let i = 0; i < eq.length && !found; i++) {
								const c = eq[i];
								let sk = Array.isArray(c.skills) ? c.skills : (libCard[c.name] && libCard[c.name].skills);
								if (sk) {
									for (let j = 0; j < sk.length; j++) {
										if (skillMatches(sk[j], skill, libSkill)) { found = true; break; }
									}
								}
							}
						}
					}
					if (!found && this.additionalSkills) {
						const add = this.additionalSkills;
						for (const src in add) {
							const a = add[src];
							if (Array.isArray(a) && (arg2 || src.indexOf("hidden:") !== 0)) {
								for (let i = 0; i < a.length; i++) {
									if (a[i] && skillMatches(a[i], skill, libSkill)) { found = true; break; }
								}
								if (found) break;
							} else if (a && typeof a === "string") {
								if (skillMatches(a, skill, libSkill)) { found = true; break; }
							}
						}
					}
					if (!found && this.tempSkills) {
						for (const ts in this.tempSkills) {
							if (skillMatches(ts, skill, libSkill)) { found = true; break; }
						}
					}
					if (!found && arg2 && this.hiddenSkills && this.hiddenSkills.length) {
						const hs = this.hiddenSkills;
						for (let i = 0; i < hs.length; i++) {
							if (skillMatches(hs[i], skill, libSkill)) { found = true; break; }
						}
					}
					if (!found && (arg2 === false || arg2 === "invisible") && this.invisibleSkills && this.invisibleSkills.length) {
						const is = this.invisibleSkills;
						for (let i = 0; i < is.length; i++) {
							if (skillMatches(is[i], skill, libSkill)) { found = true; break; }
						}
					}
					if (!found) return false;
					if (!hasAnyKey(this.forbiddenSkills) &&
						(arg4 === false || (!hasAnyKey(this.disabledSkills) && !(this.storage && this.storage.skill_blocker && this.storage.skill_blocker.length)))) {
						return true;
					}
					return game.expandSkills(this.getSkills(arg2, arg3, arg4)).indexOf(skill) !== -1;
				};
			}

			/* 8. Fast Player#getModableSkills (uses pre-indexed _gModAll, skips sort on <=1) */
			if (typeof P.getModableSkills === "function") {
				P.getModableSkills = function () {
					syncGlobalIdx();
					const libSkill = lib.skill;
					const skills = this.getSkills();
					game.expandSkills(skills);
					const out = [];
					for (let i = 0; i < skills.length; i++) {
						const s = skills[i];
						const info = libSkill[s];
						if (info && info.mod) out.push(s);
					}
					for (let i = 0; i < _gModAll.length; i++) {
						const gs = _gModAll[i];
						if (out.indexOf(gs) === -1) out.push(gs);
					}
					if (out.length > 1) out.sort((a, b) => get.priority(a) - get.priority(b));
					return out;
				};
			}

			/* 9. Fast zero-allocation Player#hasSkillTag (eliminates lib.skill.global concat/expand!) */
			if (typeof P.hasSkillTag === "function") {
				const origHasSkillTag = P.hasSkillTag;
				P.hasSkillTag = function (tag, hidden, arg, globalskill) {
					syncGlobalIdx();
					const libSkill = lib.skill;
					const libCard = lib.card;
					const gCands = globalskill !== false ? _gTagsByName[tag] : null;
					let anyCand = !!(gCands && gCands.length);
					function checkCand(s) {
						const info = libSkill[s];
						if (!info) return 0;
						if (info.ai && info.ai[tag] !== undefined) return 1;
						const grp = info.group;
						if (grp) {
							if (typeof grp === "string") {
								const gi = libSkill[grp];
								if (gi && gi.ai && gi.ai[tag] !== undefined) return 1;
							} else if (Array.isArray(grp)) {
								for (let j = 0; j < grp.length; j++) {
									const gi = libSkill[grp[j]];
									if (gi && gi.ai && gi.ai[tag] !== undefined) return 1;
								}
							}
						}
						return 0;
					}
					if (!anyCand) {
						const base = this.skills;
						for (let i = 0; i < base.length; i++) if (checkCand(base[i])) { anyCand = true; break; }
					}
					if (!anyCand) {
						const eq = this.vcardsMap && this.vcardsMap.equips;
						if (eq && eq.length) {
							for (let i = 0; i < eq.length && !anyCand; i++) {
								const c = eq[i];
								let sk = Array.isArray(c.skills) ? c.skills : (libCard[c.name] && libCard[c.name].skills);
								if (sk) for (let j = 0; j < sk.length; j++) if (checkCand(sk[j])) { anyCand = true; break; }
							}
						}
					}
					if (!anyCand && this.additionalSkills) {
						const add = this.additionalSkills;
						for (const src in add) {
							const a = add[src];
							if (Array.isArray(a) && (hidden || src.indexOf("hidden:") !== 0)) {
								for (let i = 0; i < a.length; i++) if (a[i] && checkCand(a[i])) { anyCand = true; break; }
								if (anyCand) break;
							} else if (a && typeof a === "string" && checkCand(a)) { anyCand = true; break; }
						}
					}
					if (!anyCand && this.tempSkills) {
						for (const ts in this.tempSkills) if (checkCand(ts)) { anyCand = true; break; }
					}
					if (!anyCand && hidden && this.hiddenSkills && this.hiddenSkills.length) {
						for (let i = 0; i < this.hiddenSkills.length; i++) if (checkCand(this.hiddenSkills[i])) { anyCand = true; break; }
					}
					if (!anyCand && (hidden === false || hidden === "invisible") && this.invisibleSkills && this.invisibleSkills.length) {
						for (let i = 0; i < this.invisibleSkills.length; i++) if (checkCand(this.invisibleSkills[i])) { anyCand = true; break; }
					}
					if (!anyCand) return false;

					/* Rare positive-candidate path: evaluate exact upstream semantics without scanning all global skills */
					const skills = this.getSkills(hidden);
					game.expandSkills(skills);
					if (gCands) {
						for (let i = 0; i < gCands.length; i++) {
							if (skills.indexOf(gCands[i]) === -1) skills.push(gCands[i]);
						}
					}
					for (let i = 0; i < skills.length; i++) {
						const info = libSkill[skills[i]];
						if (info && info.ai && info.ai[tag] !== undefined) {
							if (info.ai.skillTagFilter && info.ai[tag]) {
								if (info.ai.skillTagFilter(this, tag, arg) === false) continue;
							}
							if (info.ai[tag] === true) return true;
							if (info.ai[tag] == arg) return true;
						}
					}
					return false;
				};
				void origHasSkillTag;
			}
		}

		/* 10. Fast game.checkMod (zero-allocation early-out when player has 0 matching mod[name] skills!) */
		if (game && typeof game.checkMod === "function") {
			const origCheckMod = game.checkMod;
			game.checkMod = function () {
				const argc = arguments.length;
				const name = arguments[argc - 2];
				const target = arguments[argc - 1];
				if (target && typeof target.getModableSkills === "function" && Array.isArray(target.skills)) {
					syncGlobalIdx();
					const libSkill = lib.skill;
					const libCard = lib.card;
					const gMods = _gModsByName[name];
					let found = !!(gMods && gMods.length);
					function hasModFor(s) {
						const info = libSkill[s];
						if (!info) return false;
						if (info.mod && info.mod[name]) return true;
						const grp = info.group;
						if (grp) {
							if (typeof grp === "string") {
								const gi = libSkill[grp];
								if (gi && gi.mod && gi.mod[name]) return true;
							} else if (Array.isArray(grp)) {
								for (let j = 0; j < grp.length; j++) {
									const gi = libSkill[grp[j]];
									if (gi && gi.mod && gi.mod[name]) return true;
								}
							}
						}
						return false;
					}
					if (!found) {
						const base = target.skills;
						for (let i = 0; i < base.length; i++) if (hasModFor(base[i])) { found = true; break; }
					}
					if (!found) {
						const eq = target.vcardsMap && target.vcardsMap.equips;
						if (eq && eq.length) {
							for (let i = 0; i < eq.length && !found; i++) {
								const c = eq[i];
								let sk = Array.isArray(c.skills) ? c.skills : (libCard[c.name] && libCard[c.name].skills);
								if (sk) for (let j = 0; j < sk.length; j++) if (hasModFor(sk[j])) { found = true; break; }
							}
						}
					}
					if (!found && target.additionalSkills) {
						const add = target.additionalSkills;
						for (const src in add) {
							const a = add[src];
							if (Array.isArray(a) && src.indexOf("hidden:") !== 0) {
								for (let i = 0; i < a.length; i++) if (a[i] && hasModFor(a[i])) { found = true; break; }
								if (found) break;
							} else if (a && typeof a === "string" && hasModFor(a)) { found = true; break; }
						}
					}
					if (!found && target.tempSkills) {
						for (const ts in target.tempSkills) if (hasModFor(ts)) { found = true; break; }
					}
					if (!found) return arguments[argc - 3];

					/* At least 1 matching mod skill exists: collect only matching skills & priority-sort if >1 */
					const skills = target.getSkills();
					game.expandSkills(skills);
					const matched = [];
					for (let i = 0; i < skills.length; i++) {
						const s = skills[i];
						const info = libSkill[s];
						if (info && info.mod && info.mod[name]) matched.push(s);
					}
					if (gMods) {
						for (let i = 0; i < gMods.length; i++) {
							if (matched.indexOf(gMods[i]) === -1) matched.push(gMods[i]);
						}
					}
					if (!matched.length) return arguments[argc - 3];
					if (matched.length > 1) matched.sort((a, b) => get.priority(a) - get.priority(b));
					const argLen = argc - 2;
					const arg = new Array(argLen);
					for (let i = 0; i < argLen; i++) arg[i] = arguments[i];
					const lastIdx = argLen - 1;
					for (let i = 0; i < matched.length; i++) {
						const modFn = libSkill[matched[i]].mod[name];
						const res = modFn.apply(this, arg);
						if (res !== undefined && typeof arg[lastIdx] !== "object") {
							arg[lastIdx] = res;
						}
					}
					return arg[lastIdx];
				}
				return origCheckMod.apply(this, arguments);
			};
		}

		/* 11. Fast GameEvent#trigger (skips tempSkills work when empty, avoids per-seat closures/sorts, lazy playerMap) */
		const GE = lib && lib.element && lib.element.GameEvent && lib.element.GameEvent.prototype;
		if (GE && typeof GE.trigger === "function") {
			const ROLES = ["player", "source", "target", "global"];
			let _relNames = null;
			function cmpPriDesc(a, b) { return b.priority - a.priority; }
			GE.trigger = function (name) {
				if (_status.video) return;
				if (!_status.gameDrawed) {
					const nm = this.name;
					if (nm === "lose" || nm === "gain" || nm === "loseAsync" || nm === "equip" || nm === "addJudge" || nm === "addToExpansion") return;
				}
				if (name === "gameDrawEnd") _status.gameDrawed = true;
				if (name === "gameStart") {
					lib.announce.publish("Noname.Game.Event.GameStart", {});
					lib.announce.publish("gameStart", {});
					if (_status.brawl && _status.brawl.gameStart) _status.brawl.gameStart();
					if (lib.config.show_cardpile && ui.cardPileButton) ui.cardPileButton.style.display = "";
					if (lib.config.show_commonCardpile && ui.commonCardPileButton) ui.commonCardPileButton.style.display = "";
					_status.gameStarted = true;
					game.showHistory();
				}
				if (!lib.hookmap[name]) return;
				if (!game.players || !game.players.length) return;
				const event = this;
				if (event.filterStop && event.filterStop()) return;
				let start = null;
				const cands0 = _status.currentPhase;
				if (cands0 && get.itemtype(cands0) == "player") start = cands0;
				else if (event.source && get.itemtype(event.source) == "player") start = event.source;
				else if (event.player && get.itemtype(event.player) == "player") start = event.player;
				else if (game.me && get.itemtype(game.me) == "player") start = game.me;
				else if (game.players[0] && get.itemtype(game.players[0]) == "player") start = game.players[0];
				if (!start) return;
				if (game.players.indexOf(start) === -1 && game.dead.indexOf(start) === -1) {
					start = game.findNext(start);
				}
				const firstDo = { player: "firstDo", todoList: [], doneList: [] };
				const lastDo = { player: "lastDo", todoList: [], doneList: [] };
				const doingList = [];
				const map = lib.relatedTrigger;
				if (!_relNames && map) _relNames = Object.keys(map);
				const gHook = lib.hook.globalskill;
				const hook = lib.hook;
				const libSkill = lib.skill;
				const rk0 = "player_" + name, rk1 = "source_" + name, rk2 = "target_" + name, rk3 = "global_" + name;
				const s0 = "_" + rk0, s1 = "_" + rk1, s2 = "_" + rk2, s3 = "_" + rk3;
				let player = start;
				let allbool = false;
				function addSkillToDoing(skill, p, doingTodo, added) {
					if (!skill) return;
					if (Array.isArray(skill)) {
						for (let i = 0; i < skill.length; i++) addSkillToDoing(skill[i], p, doingTodo, added);
						return;
					}
					if (added[skill]) return;
					added[skill] = true;
					const info = libSkill[skill];
					if (!info) return;
					const list = info.firstDo ? firstDo.todoList : (info.lastDo ? lastDo.todoList : doingTodo);
					const priority = get.priority(skill);
					if (typeof info.getIndex === "function") {
						const indexedResult = info.getIndex(event, p, name);
						if (typeof indexedResult === "number") {
							for (let i = 0; i < indexedResult; i++) {
								list.push({ skill, player: p, priority, indexedData: true });
							}
						} else if (indexedResult != null && typeof indexedResult !== "string" && typeof indexedResult[Symbol.iterator] === "function") {
							for (const indexedData of indexedResult) {
								list.push({ skill, player: p, priority, indexedData });
							}
						}
					} else {
						list.push({ skill, player: p, priority });
					}
					allbool = true;
				}
				do {
					if (hasAnyKey(player.tempSkills)) {
						const notemp = player.skills.slice();
						for (const j in player.additionalSkills) {
							if (j.indexOf("hidden:") !== 0) notemp.addArray(player.additionalSkills[j]);
						}
						const toExpire = [];
						for (const skill in player.tempSkills) {
							if (notemp.indexOf(skill) !== -1) continue;
							const expire = player.tempSkills[skill];
							let matched = false;
							if (typeof expire === "function") {
								matched = !!expire(event, player, name);
							} else if (get.objtype(expire) === "object") {
								for (let ri = 0; ri < 4; ri++) {
									const role = ROLES[ri];
									if (role !== "global" && player !== event[role]) continue;
									const er = expire[role];
									if (!er) continue;
									const checkOne = function (tr) {
										if (tr == name) return true;
										if (!_relNames) return false;
										for (let ni = 0; ni < _relNames.length; ni++) {
											const ev = _relNames[ni];
											if (tr && tr.indexOf(ev) === 0) {
												const tail = tr.slice(ev.length);
												const arr = map[ev];
												for (let ai = 0; ai < arr.length; ai++) {
													if (arr[ai] + tail == name) return true;
												}
												return false;
											}
										}
										return false;
									};
									if (Array.isArray(er)) {
										for (let ei = 0; ei < er.length; ei++) if (checkOne(er[ei])) { matched = true; break; }
									} else if (checkOne(er)) {
										matched = true;
									}
									if (matched) break;
								}
							}
							if (matched) toExpire.push(skill);
						}
						for (let xi = 0; xi < toExpire.length; xi++) {
							const sk = toExpire[xi];
							delete player.tempSkills[sk];
							player.removeSkill(sk);
						}
					}
					const todoList = [];
					const pid = player.playerid;
					const h0g = gHook[rk0], h0p = hook[pid + s0];
					const h1g = gHook[rk1], h1p = hook[pid + s1];
					const h2g = gHook[rk2], h2p = hook[pid + s2];
					const h3g = gHook[rk3], h3p = hook[pid + s3];
					if (h0g || h0p || h1g || h1p || h2g || h2p || h3g || h3p) {
						const added = Object.create(null);
						if (h0g) addSkillToDoing(h0g, player, todoList, added);
						if (h0p) addSkillToDoing(h0p, player, todoList, added);
						if (h1g) addSkillToDoing(h1g, player, todoList, added);
						if (h1p) addSkillToDoing(h1p, player, todoList, added);
						if (h2g) addSkillToDoing(h2g, player, todoList, added);
						if (h2p) addSkillToDoing(h2p, player, todoList, added);
						if (h3g) addSkillToDoing(h3g, player, todoList, added);
						if (h3p) addSkillToDoing(h3p, player, todoList, added);
						if (todoList.length > 1) todoList.sort(cmpPriDesc);
					}
					doingList.push({ player, todoList, doneList: [] });
					player = player.nextSeat;
				} while (player && player !== start);

				if (!allbool) return null;
				if (firstDo.todoList.length > 1) firstDo.todoList.sort(cmpPriDesc);
				if (lastDo.todoList.length > 1) lastDo.todoList.sort(cmpPriDesc);
				doingList.unshift(firstDo);
				doingList.push(lastDo);
				const playerMap = game.players.concat(game.dead).sortBySeat(start);
				const next = game.createEvent("arrangeTrigger", false, event);
				next.setContent("arrangeTrigger");
				next.doingList = doingList;
				next._trigger = event;
				next.triggername = name;
				next.playerMap = playerMap;
				event._triggering = next;
				next.then(() => (event._triggering = void 0));
				return next;
			};
		}
	})();

	game.export = function (data, name) {
		const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data || 0);
		__nn.vfs_write_bytes(`saves/export_${name || "noname"}.dat`, bytes);
	};
	game.exit = function () {
		__nn.quit();
	};
	/* Keep upstream game.reload() intact so pending IndexedDB writes flush before window.location.reload() -> __nn.reload(). */
	game.open = function (url) {
		__nn.log(`[vita] game.open ignored on console: ${url}`);
	};
	__nn.log("vita_preload: VitaFileSystemAdapter + PS Vita mobile landscape defaults installed");
}
