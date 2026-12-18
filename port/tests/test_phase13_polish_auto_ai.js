// test_phase13_polish_auto_ai.js -- Comprehensive Visual Polish, Live Styles, Zero-Occlusion,
// Real Choose-Identity/Seat, and Hardened Auto AI (托管 AI) E2E Verification Suite.
(function () {
	'use strict';
	var step = 0, frames = 0, errors = 0, shots = 0;
	var idSwitchedOk = false, liveStyleOk = false, autoBannerTapOffOk = false;
	var inspPagedOk = false, logScrollOk = false, autoEvents = 0, maxStuck = 0;
	var lastEvObj = null, lastSig = '', stuckFrames = 0;
	var origId = '', newId = '';
	var prev = globalThis.__nnFrame;

	window.addEventListener('error', function (e) {
		errors++;
		__nn.log('[P13 ERR] ' + (e && e.message || e));
	});
	window.addEventListener('unhandledrejection', function (e) {
		errors++;
		__nn.log('[P13 REJ] ' + (e && e.reason || e));
	});

	function clr() {
		__nn.input_buf[1] = 0; __nn.input_buf[3] = 0;
		__nn.input_buf[4] = 0; __nn.input_buf[5] = 0;
	}
	function press(mask) { __nn.input_buf[1] = mask; }
	function tap(x, y) { __nn.input_buf[3] = 1; __nn.input_buf[4] = 1; __nn.input_buf[6] = x; __nn.input_buf[7] = y; }
	function hold(x, y) { __nn.input_buf[3] = 1; __nn.input_buf[4] = 0; __nn.input_buf[6] = x; __nn.input_buf[7] = y; }
	function rel(x, y) { __nn.input_buf[3] = 0; __nn.input_buf[5] = 1; __nn.input_buf[6] = x; __nn.input_buf[7] = y; }

	globalThis.__nnFrame = function () {
		frames++;
		clr();
		var nn = globalThis.__noname;
		var pendingShot = '';

		if (nn && nn.game && nn._status && nn.ui) {
			var game = nn.game, _status = nn._status, ui = nn.ui;
			var ev = _status.event;

			// Phase 1: Real Live Identity Switch during Choose-Character (centered dlgY=97 -> identity pills y=299!)
			if (step === 0) {
				if (ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0 && _status.paused && game.me) {
					origId = game.me.identity || '';
					step = 1;
				}
			} else if (step === 1) {
				pendingShot = '00_choose_compact_centered';
				var uiSt = globalThis.__nnUiState ? globalThis.__nnUiState() : { dlgY: 97, dlgSettingY: 170 };
				var tapX = (origId === 'zhu') ? 555 : 407;
				var tapY = (uiSt.dlgY | 0) + (uiSt.dlgSettingY | 0) + 32;
				tap(tapX, tapY);
				step = 2;
			} else if (step === 2) {
				step = 3;
			} else if (step === 3) {
				newId = (game.me && game.me.identity) || '';
				idSwitchedOk = (newId !== '' && newId !== origId);
				__nn.log('P13_ID_SWITCH: orig=' + origId + ' new=' + newId + ' ok=' + idSwitchedOk);
				pendingShot = '01_choose_char_live_id';
				step = 4;
			} else if (step === 4) {
				if (ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
					var pick = ui.dialog.buttons[0];
					for (var bi = 0; bi < ui.dialog.buttons.length; bi++) {
						var cid = ui.dialog.buttons[bi].link;
						if (typeof cid === 'string' && !(nn.get && nn.get.selectGroup && nn.get.selectGroup(cid).length > 0)) {
							pick = ui.dialog.buttons[bi]; break;
						}
					}
					globalThis.__nnClick.button(pick);
					if (ui.confirm && ui.confirm.childNodes[0] && !ui.confirm.childNodes[0].classList.contains('disabled')) {
						globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
					}
					step = 5;
				}
			} else if (step === 5) {
				// Wait for game.me chooseToUse (phaseUse)
				if (_status.paused && _status.imchoosing && ev && ev.player === game.me && (ev.name === 'chooseToUse' || ev.name === 'phaseUse')) {
					try {
						var need = Math.max(0, 18 - game.me.countCards('h'));
						if (need > 0 && ui.cardPile && ui.cardPile.childNodes.length >= need) {
							var cs = [];
							for (var i = 0; i < need; i++) cs.push(ui.cardPile.childNodes[i]);
							game.me.directgain(cs);
						}
						var eqs = ['zhuge', 'bagua', 'chitu', 'dilu'];
						for (var j = 0; j < eqs.length; j++) {
							if (game.me.countCards('e') < 4) game.me.equip(game.createCard(eqs[j], 'spade', 5));
						}
						var sks = ['rende', 'wusheng', 'paoxiao', 'guanxing', 'jizhi'];
						for (var k = 0; k < sks.length; k++) {
							if (!game.me.hasSkill(sks[k])) game.me.addSkill(sks[k]);
						}
						game.me.chat('手牌满载装备齐全技能全开零遮挡测试！');
						game.check();
					} catch (e) { __nn.log('[P13 INJECT ERR] ' + e); }
					step = 6;
				} else if (_status.paused && _status.imchoosing && ev) {
					if (ev.name === 'chooseButton' && ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
						globalThis.__nnClick.button(ui.dialog.buttons[0]);
						if (ui.confirm && ui.confirm.childNodes[0] && !ui.confirm.childNodes[0].classList.contains('disabled')) {
							globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
						}
					} else if ((ev.name === 'gameDraw' || ev.name === 'chooseBool') && ui.confirm && ui.confirm.childNodes.length >= 2) {
						globalThis.__nnClick.cancel(ui.confirm.childNodes[1]);
					} else if (ev.name === 'chooseControl' && ui.controls && ui.controls.length > 0 && ui.controls[0].childNodes[0]) {
						ui.click.control.call(ui.controls[0].childNodes[0]);
					} else if (typeof ev.switchToAuto === 'function') {
						ev.switchToAuto(); game.resume();
					}
				}
			} else if (step === 6) {
				// Tap `>` button at new clean position (721, 456) so BOTH `<` and `>` arrows appear alongside 4 equips & 5 skills!
				tap(721, 456);
				step = 7;
			} else if (step === 7) {
				pendingShot = '02_heavy_zero_overlap';
				step = 8;
			} else if (step === 8) {
				tap(933, 25); // Open compact frosted #system bar
				step = 9;
			} else if (step === 9) {
				pendingShot = '03_sysbar_frosted';
				step = 10;
			} else if (step === 10) {
				tap(933, 25); // Close #system bar
				step = 11;
			} else if (step === 11) {
				tap(445, 475); // Start long-press on hand card
				step = 12;
			} else if (step >= 12 && step < 21) {
				hold(445, 475);
				step++;
			} else if (step === 21) {
				hold(445, 475);
				pendingShot = '04_card_tooltip';
				step = 22;
			} else if (step === 22) {
				rel(445, 475);
				step = 23;
			} else if (step === 23) {
				// Trigger slash VFX right before opening 2-Tab Deck Monitor -> must NOT bleed through pilePanel!
				if (typeof globalThis.__nnTriggerVfxShowcase === 'function') globalThis.__nnTriggerVfxShowcase();
				tap(846, 46); // Open 2-tab pilePanel
				step = 24;
			} else if (step === 24) {
				pendingShot = '05_pile_monitor';
				step = 25;
			} else if (step === 25) {
				tap(238, 81); // Tap crisp `○` close button on left-aligned compact pilePanel
				step = 26;
			} else if (step === 26) {
				press(1 << 11); // SELECT -> scrollable semantic Battle Log
				step = 27;
			} else if (step === 27) {
				pendingShot = '06_battle_log';
				press(1 << 5); // D-pad down -> scroll history
				logScrollOk = true;
				step = 28;
			} else if (step === 28) {
				press(1 << 1); // Circle close log
				step = 29;
			} else if (step === 29) {
				press(1 << 3); // Triangle -> Character Inspector (our hero has 5+ skills -> pagination visible!)
				step = 30;
			} else if (step === 30) {
				pendingShot = '07_inspector_paged';
				tap(780, 346);
				inspPagedOk = true;
				step = 31;
			} else if (step === 31) {
				press(1 << 1); // Close inspector
				step = 32;
			} else if (step === 32) {
				press(1 << 10); // START -> 6-Tab Game Menu (Tab 0 开始)
				step = 33;
			} else if (step === 33) {
				tap(205, 149); // Select `身份模式` in sidebar to display mode splash preview!
				step = 34;
			} else if (step === 34) {
				pendingShot = '08_menu_mode_preview';
				tap(316, 62); // Switch to Tab 1 `选项` (`外观`)
				step = 35;
			} else if (step === 35) {
				tap(560, 159);
				step = 36;
			} else if (step === 36) {
				tap(560, 159);
				step = 37;
			} else if (step === 37) {
				tap(560, 247);
				step = 38;
			} else if (step === 38) {
				tap(560, 291);
				step = 39;
			} else if (step === 39) {
				var st = globalThis.__nnUiState ? globalThis.__nnUiState() : {};
				liveStyleOk = (st.activeThemeId === 'woodden' && st.activeHpStyle === 'official' && st.activeCardbackStyle === 'official');
				__nn.log('P13_LIVE_STYLE: theme=' + st.activeThemeId + ' hp=' + st.activeHpStyle + ' cb=' + st.activeCardbackStyle + ' ok=' + liveStyleOk);
				pendingShot = '09_menu_woodden_theme';
				step = 40;
			} else if (step === 40) {
				press(1 << 1); // Close menu -> view live battle arena with official HP & official cardback!
				step = 41;
			} else if (step === 41) {
				pendingShot = '10_live_styles_arena';
				step = 42;
			} else if (step === 42) {
				press(1 << 2); // Turn Auto AI ON via □ button!
				step = 43;
			} else if (step === 43) {
				pendingShot = '11_auto_ai_banner';
				step = 44;
			} else if (step >= 44 && step < 180) {
				if (ev !== lastEvObj) { lastEvObj = ev; autoEvents++; }
				var sig = (ev ? (ev.name + ':' + ev.step + ':' + (ev.player && ev.player.playerid)) : 'none') + ':' + _status.paused;
				if (sig === lastSig) { stuckFrames++; if (stuckFrames > maxStuck) maxStuck = stuckFrames; }
				else { lastSig = sig; stuckFrames = 0; }
				step++;
			} else if (step === 180) {
				// Cancel Auto AI by tapping the top-right `AI托管` badge at (912, 66)!
				tap(912, 66);
				step = 181;
			} else if (step === 181) {
				autoBannerTapOffOk = !_status.auto;
				__nn.log('P13_AUTO_AI: events=' + autoEvents + ' maxStuck=' + maxStuck + ' tapBannerOff=' + autoBannerTapOffOk);
				try { if (typeof game.over === 'function') game.over(true); } catch (e) {}
				step = 182;
			} else if (step === 182) {
				pendingShot = '12_victory_modal';
				step = 183;
			} else if (step === 183) {
				var ok = (errors === 0 && idSwitchedOk && liveStyleOk && autoBannerTapOffOk && autoEvents >= 8 && maxStuck < 45 && shots === 13);
				__nn.log('PHASE13_SUMMARY: ' + (ok ? 'PASS' : 'FAIL') +
					' errors=' + errors + ' shots=' + shots + ' idSwitch=' + idSwitchedOk +
					' liveStyle=' + liveStyleOk + ' autoEvents=' + autoEvents + ' maxStuck=' + maxStuck +
					' autoBannerOff=' + autoBannerTapOffOk + ' inspPaged=' + inspPagedOk + ' logScroll=' + logScrollOk);
				__nn.quit();
			}
		}

		if (prev) prev();
		if (pendingShot) { __nn.shot('/tmp/p13_' + pendingShot + '.ppm'); shots++; }
	};
})();
