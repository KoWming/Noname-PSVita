// test_phase8_complete.js -- Phase 8 Complete Verification:
//   Reload 0 (Identity + Auto-Mounted External DLC `dlc_char_extra.pak`):
//     1. Verifies external `dlc_char_extra.pak` auto-mounted & loaded 神关羽/神曹操 (`lib.character.shen_guanyu`)
//     2. Verifies live flying cards (`$throw`/`$draw`) + seat impact flash halos (`$damage`/`$recover`) -> PNG
//     3. Verifies Android long-press (>= 360ms hold) hand card rule tooltip -> PNG -> release dismiss
//     4. Verifies Android finger-swipe drag scrolling across 18 hand cards (`handOffset > 0`)
//     5. Verifies sectioned `choosePlayerCard` (`hej`: 手牌 `liusha.png` + 装备 + 判定 micro-chips) -> PNG
//   Reload 1 (`single` 新1v1): boots cleanly (2 players) -> PNG
//   Reload 2 (`versus` 2v2 对决): boots cleanly (4 players) -> PNG
//   Reload 3 (`boss` 挑战 Boss): boots cleanly -> PNG -> [PHASE8 PASS]!
(function () {
	var rc = __nn.reload_count();
	var f = 0;
	var picked = false;
	var errors = 0;
	var prev = globalThis.__nnFrame;

	window.addEventListener('error', function (e) {
		errors++;
		__nn.log('[P8 ERR rc=' + rc + '] ' + (e && e.message || e));
	});

	function setTouch(down, pressed, released, x, y) {
		__nn.input_buf[3] = down ? 1 : 0;
		__nn.input_buf[4] = pressed ? 1 : 0;
		__nn.input_buf[5] = released ? 1 : 0;
		__nn.input_buf[6] = x | 0;
		__nn.input_buf[7] = y | 0;
	}
	function clearTouch() { setTouch(0, 0, 0, 0, 0); }

	function switchModeAndReload(nextMode) {
		var raw = __nn.vfs_read_text('saves/idb_config.json');
		var cfg = raw ? JSON.parse(raw) : {};
		cfg.mode = nextMode;
		__nn.vfs_write_bytes('saves/idb_config.json', new TextEncoder().encode(JSON.stringify(cfg)));
		__nn.reload();
	}

	globalThis.__nnFrame = function () {
		f++;
		var nn = globalThis.__noname;

		if (rc === 0) {
			// B. Long-press centered hand card at (445, 475) across f=60..65 (5 * 120ms = 600ms >= 360ms!)
			if (f === 60) setTouch(1, 1, 0, 445, 475);
			else if (f >= 61 && f <= 66) setTouch(1, 0, 0, 445, 475);
			else if (f === 67) setTouch(0, 0, 1, 445, 475);
			// C. Horizontal finger swipe left across 18 hand cards (f=72..78: x 700 -> 400!)
			else if (f === 72) setTouch(1, 1, 0, 700, 475);
			else if (f === 73) setTouch(1, 0, 0, 640, 475);
			else if (f === 74) setTouch(1, 0, 0, 580, 475);
			else if (f === 75) setTouch(1, 0, 0, 520, 475);
			else if (f === 76) setTouch(1, 0, 0, 460, 475);
			else if (f === 77) setTouch(1, 0, 0, 400, 475);
			else if (f === 78) setTouch(0, 0, 1, 400, 475);
			else clearTouch();
		} else {
			clearTouch();
		}

		if (prev) prev();
		clearTouch();

		if (!nn || !nn.game || !nn.lib || !nn.ui || !nn._status) return;
		var game = nn.game, lib = nn.lib, ui = nn.ui, _status = nn._status;

		if (rc === 0) {
			if (!picked && f >= 14 && _status.paused && _status.event && _status.event.name === 'chooseButton' &&
			    ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
				// 1. Verify auto-mounted external DLC `dlc_char_extra.pak` loaded 神将 characters!
				var paks = typeof __nn.mounted_paks === 'function' ? __nn.mounted_paks() : [];
				var hasExtraPak = paks.indexOf('dlc_char_extra.pak') >= 0;
				var hasShen = !!(lib.character && lib.character.shen_guanyu && lib.character.shen_caocao);
				__nn.log('[P8 DLC] mounted_paks=' + JSON.stringify(paks) + ' hasExtraPak=' + hasExtraPak + ' hasShen=' + hasShen + ' totalChars=' + Object.keys(lib.character || {}).length);
				if (!hasExtraPak || !hasShen) {
					throw new Error('External DLC auto-mount failed: pak=' + hasExtraPak + ' shen=' + hasShen);
				}
				globalThis.__nnClick.button(ui.dialog.buttons[0]);
				if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
					globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
				}
				picked = true;
				return;
			}
			if (picked && ((f < 46) || (f >= 68 && f <= 71)) && _status.paused && _status.event &&
			    (_status.event.name === 'chooseBool' || _status.event.name === 'chooseToUse' || _status.event.name === 'chooseToRespond') &&
			    ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 1) {
				var cNode = ui.confirm.childNodes[ui.confirm.childNodes.length - 1];
				if (cNode && cNode.link === 'cancel') {
					globalThis.__nnClick.cancel(cNode);
					return;
				}
			}

			// A. Trigger real flying cards + damage/recover impact flashes at f=50 (exact upstream signatures!)
			if (f === 50 && game.me && game.players && game.players.length >= 3) {
				var oppA = game.me.nextSeat || game.players[1];
				var oppB = (oppA && oppA.nextSeat) || game.players[2];
				var hCards = game.me.getCards('h');
				if (hCards.length >= 1 && typeof game.me.$throw === 'function') game.me.$throw([hCards[0]]);
				if (oppA && typeof oppA.$draw === 'function') oppA.$draw(2);
				if (oppA && typeof oppA.$damage === 'function') oppA.$damage(game.me);
				if (oppB && typeof oppB.$recover === 'function') oppB.$recover();
			}
			if (f === 52) {
				var stF = globalThis.__nnUiState();
				__nn.log('[P8 FLY/FLASH] flySpawnTotal=' + stF.flySpawnTotal + ' flashSpawnTotal=' + stF.flashSpawnTotal);
				if (stF.flySpawnTotal < 3 || stF.flashSpawnTotal < 2) {
					throw new Error('Flying card or flash hook did not fire: fly=' + stF.flySpawnTotal + ' flash=' + stF.flashSpawnTotal);
				}
				__nn.shot('/tmp/noname_p8_fly_flash.ppm');
			}

			// Ensure game.me holds >= 1 card and no stray AI dialog blocks long-press test at f=60..66
			if (f === 58 && game.me) {
				if (ui.dialog && ui.dialogs && ui.dialogs.indexOf(ui.dialog) >= 0 && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
					ui.dialog.close();
				}
				if (typeof game.me.countCards === 'function' && game.me.countCards('h') === 0 && typeof game.me.directgain === 'function') {
					game.me.directgain(nn.get.cards(2));
				}
			}
			// B. Verify Long-Press Card Tooltip opened at f=65 and closed at f=68
			if (f === 65) {
				var stLP = globalThis.__nnUiState();
				if (!stLP.cardTipOpen) throw new Error('Expected cardTipOpen=true during long-press on hand card #0');
				__nn.shot('/tmp/noname_p8_longpress_tip.ppm');
				__nn.log('[P8] Verified Android long-press hand card tooltip open');
			}
			if (f === 68) {
				if (globalThis.__nnUiState().cardTipOpen) throw new Error('Expected cardTipOpen=false after touch release');
				// Ensure no modal dialog covers hand swipe and boost hand to 18 cards cleanly
				if (ui.dialog && ui.dialogs && ui.dialogs.indexOf(ui.dialog) >= 0 && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
					ui.dialog.close();
				}
				if (game.me && typeof game.me.directgain === 'function') {
					var curH = game.me.countCards('h');
					if (curH < 18) game.me.directgain(nn.get.cards(18 - curH));
				}
			}
			if (f === 79) {
				var stSw = globalThis.__nnUiState();
				__nn.log('[P8 SWIPE] handOffset after finger swipe=' + stSw.handOffset);
				if (stSw.handOffset <= 0) throw new Error('Expected touch swipe left to scroll >12 hand cards, got handOffset=' + stSw.handOffset);
			}

			// D. Trigger real `choosePlayerCard(opp, 'hej', true)` to showcase 手牌/装备/判定 zone chips!
			if (f === 81 && game.me) {
				var target = game.me.nextSeat || (game.players && game.players[1]);
				if (target && typeof game.createCard === 'function') {
					var eq1 = game.createCard('qinggang', 'spade', 6);
					var jd1 = game.createCard('lebu', 'heart', 6);
					if (eq1 && typeof target.$equip === 'function') target.$equip(eq1);
					if (jd1 && typeof target.addJudge === 'function') target.addJudge(jd1);
				}
				if (target && typeof game.me.choosePlayerCard === 'function') {
					// Launch real choosePlayerCard and resume current pause if waiting on phaseUse
					game.me.choosePlayerCard(target, 'hej', true);
					if (_status.paused) game.resume();
				}
			}
			if (f === 88) {
				var btnLen = ui.dialog && ui.dialog.buttons ? ui.dialog.buttons.length : 0;
				__nn.log('[P8 HEJ] ev=' + (_status.event && _status.event.name) + ' choosePlayerCard buttons=' + btnLen);
				if (btnLen < 2) throw new Error('Expected choosePlayerCard hej buttons >= 2, got ' + btnLen);
				__nn.shot('/tmp/noname_p8_hej_dialog.ppm');
				if (errors > 0) throw new Error('Errors in rc=0: ' + errors);
				switchModeAndReload('single');
			}
		} else if (rc === 1) {
			// Reload 1: 新1v1 (`single`) mode verification
			if (f === 36) {
				var m1 = lib.config ? lib.config.mode : '?';
				var p1 = game.players ? game.players.length : 0;
				__nn.log('[P8 rc=1] single (新1v1) check: mode=' + m1 + ' players=' + p1 + ' errors=' + errors);
				__nn.shot('/tmp/noname_p8_single.ppm');
				if (m1 !== 'single' || p1 !== 2 || errors > 0) {
					throw new Error('single mode failed: mode=' + m1 + ' p=' + p1 + ' err=' + errors);
				}
				switchModeAndReload('versus');
			}
		} else if (rc === 2) {
			// Reload 2: 对决 (`versus` 2v2) mode verification
			if (f === 36) {
				var m2 = lib.config ? lib.config.mode : '?';
				var p2 = game.players ? game.players.length : 0;
				__nn.log('[P8 rc=2] versus (2v2 对决) check: mode=' + m2 + ' players=' + p2 + ' errors=' + errors);
				__nn.shot('/tmp/noname_p8_versus.ppm');
				if (m2 !== 'versus' || p2 < 4 || errors > 0) {
					throw new Error('versus mode failed: mode=' + m2 + ' p=' + p2 + ' err=' + errors);
				}
				switchModeAndReload('boss');
			}
		} else if (rc === 3) {
			// Reload 3: 挑战 Boss (`boss`) mode verification — pick Boss & enter live Boss arena!
			if (f === 22 && _status.event && _status.event.dialog && _status.event.dialog.buttons && _status.event.dialog.buttons.length > 0) {
				__nn.log('[P8 rc=3] boss picker buttons=' + _status.event.dialog.buttons.length);
				// Click `应战` control to launch live Boss vs 3 Challengers match!
				if (ui.controls && ui.controls.length > 0) {
					for (var bc = 0; bc < ui.controls.length; bc++) {
						var c0 = ui.controls[bc] && ui.controls[bc].childNodes && ui.controls[bc].childNodes[0];
						if (c0 && String(c0.textContent || '').indexOf('应战') >= 0) {
							ui.click.control.call(c0);
							break;
						}
					}
				}
			}
			if (f === 48) {
				var m3 = lib.config ? lib.config.mode : '?';
				var p3 = game.players ? game.players.length : 0;
				__nn.log('[P8 rc=3] boss (挑战Boss) live arena check: mode=' + m3 + ' players=' + p3 + ' errors=' + errors);
				__nn.shot('/tmp/noname_p8_boss.ppm');
				if (m3 !== 'boss' || p3 < 2 || errors > 0) {
					throw new Error('boss mode failed: mode=' + m3 + ' p=' + p3 + ' err=' + errors);
				}
				__nn.log('[PHASE8 PASS] Verified external DLC auto-mount (神将 extra), flying cards, damage/heal flashes, long-press card tooltip, finger-swipe >12 hand scroll, hej zone chips, and all modes (single 1v1 / versus 2v2 / boss)!');
				__nn.quit();
			}
		}
	};
})();
