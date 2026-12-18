// test_phase11_shousha_visual.js -- Comprehensive Visual & Behavioral Audit of the Ten-Year Shousha UI Overhaul
(function () {
	'use strict';
	var f = 0;
	var picked = false;
	var errors = 0;
	var pendingTap = null;
	var prev = globalThis.__nnFrame;

	window.addEventListener('error', function (e) {
		errors++;
		__nn.log('[P11 ERR] ' + (e && e.message || e));
	});
	window.addEventListener('unhandledrejection', function (e) {
		errors++;
		__nn.log('[P11 REJ] ' + (e && e.reason || e));
	});

	function clearInput() { __nn.input_buf[1] = 0; __nn.input_buf[4] = 0; }

	globalThis.__nnFrame = function () {
		f++;
		var nn = globalThis.__noname;
		clearInput();
		if (f === 65) __nn.input_buf[1] = (1 << 3);  // TRIANGLE -> Inspector
		if (f === 70) __nn.input_buf[1] = (1 << 1);  // CIRCLE -> close Inspector
		if (f === 78) __nn.input_buf[1] = (1 << 10); // START -> Game Menu (Tab 0)
		if (f === 83) __nn.input_buf[1] = (1 << 9);  // R -> Tab 1 (选项 -> 外观)
		if (f === 88) __nn.input_buf[1] = (1 << 1);  // CIRCLE -> close Menu
		if (pendingTap) {
			__nn.input_buf[4] = 1;
			__nn.input_buf[6] = pendingTap.x | 0;
			__nn.input_buf[7] = pendingTap.y | 0;
			pendingTap = null;
		}
		if (prev) prev();
		clearInput();

		if (!nn || !nn.game || !nn.lib || !nn.ui || !nn._status) return;
		var game = nn.game, ui = nn.ui, _status = nn._status;

		// 1. Capture Full-Height Mode-Cover Main Menu (`01_main_menu`)
		if (f === 8) {
			globalThis.__nnOpenMainMenu(true);
		}
		if (f === 10) {
			__nn.shot('/tmp/p11_01_main_menu.ppm');
			globalThis.__nnOpenMainMenu(false);
		}

		// 2. Capture Shousha Choose-Character Overlay (`02_choose_character`) BEFORE confirming!
		if (f === 12 && ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
			// Highlight card #2 (cleanly showing `已选` crimson tag + orange glow + skill preview!)
			var pickIdx = Math.min(2, ui.dialog.buttons.length - 1);
			for (var bi = 0; bi < ui.dialog.buttons.length; bi++) {
				var cid = ui.dialog.buttons[bi].link;
				if (typeof cid === 'string' && !(nn.get && nn.get.selectGroup && nn.get.selectGroup(cid).length > 0)) {
					pickIdx = bi; break;
				}
			}
			ui.dialog.buttons[pickIdx].classList.add('selected');
			ui._p11PickBtn = ui.dialog.buttons[pickIdx];
		}
		if (f === 14) {
			__nn.shot('/tmp/p11_02_choose_char.ppm');
			var btn0 = ui._p11PickBtn || (ui.dialog && ui.dialog.buttons && ui.dialog.buttons[0]);
			if (btn0) {
				btn0.classList.remove('selected');
				globalThis.__nnClick.button(btn0);
				if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0] &&
				    !ui.confirm.childNodes[0].classList.contains('disabled')) {
					globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
				}
			}
			picked = true;
			return;
		}
		if (picked && f < 45 && _status.paused && _status.event) {
			if (_status.event.name === 'chooseButton' && ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
				globalThis.__nnClick.button(ui.dialog.buttons[0]);
				if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0] &&
				    !ui.confirm.childNodes[0].classList.contains('disabled')) {
					globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
				}
				return;
			}
			if ((_status.event.name === 'gameDraw' || _status.event.name === 'chooseBool') &&
			    ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 2) {
				globalThis.__nnClick.cancel(ui.confirm.childNodes[1]);
				return;
			}
			if (_status.event.name === 'chooseControl' && ui.controls && ui.controls.length > 0) {
				var cCtrl = ui.controls[0];
				if (cCtrl && cCtrl.childNodes && cCtrl.childNodes[0]) {
					ui.click.control.call(cCtrl.childNodes[0]);
					return;
				}
			}
		}

		// 3. Give game.me iconic Ten-Year cards (过河拆桥 / 杀 / 大宛 / 雷杀 / 闪) and capture Battle Shousha (`03_battle_shousha`)!
		if (f === 48 && game.me && typeof game.createCard === 'function' && typeof game.me.directgain === 'function') {
			var oldH = game.me.getCards('h');
			if (oldH && oldH.length) game.me.lose(oldH, ui.cardPile);
			var sample = [
				game.createCard('guohe', 'spade', 4),
				game.createCard('sha', 'spade', 8),
				game.createCard('dawan', 'spade', 13),
				game.createCard('sha', 'spade', 6, 'thunder'),
				game.createCard('shan', 'diamond', 8)
			].filter(Boolean);
			game.me.directgain(sample);
			if (sample[0]) sample[0].classList.add('selected');
			for (var i = 0; i < sample.length; i++) sample[i].classList.add('selectable');
			if (game.players && game.players[1]) game.players[1].classList.add('selectable');
		}
		if (f === 52) {
			__nn.shot('/tmp/p11_03_battle_shousha.ppm');
			// 4. Trigger full Spine VFX + Fiery Slash Beam + Skill Cut-In Banner (`11_battle_vfx`)!
			if (typeof globalThis.__nnTriggerVfxShowcase === 'function') globalThis.__nnTriggerVfxShowcase();
			if (ui.ordering && typeof game.createCard === 'function') {
				ui.ordering.appendChild(game.createCard('sha', 'heart', 10, 'fire'));
			}
		}
		if (f === 56) {
			__nn.shot('/tmp/p11_04_battle_vfx.ppm');
			if (ui.ordering) ui.ordering.childNodes.length = 0;
		}

		// 5. Capture Dark-Gold Character Inspector (`04_inspector`) at f=67
		if (f === 67) __nn.shot('/tmp/p11_05_inspector.ppm');

		// 6. Tap Gold 三国杀 Deck Pile at (846, 46) -> capture 2-Tab Deck Monitor (`08_deck_monitor`)
		if (f === 72) pendingTap = { x: 846, y: 46 };
		if (f === 75) {
			if (!globalThis.__nnUiState().pileOpen) throw new Error('Expected pileOpen=true after tapping gold deck');
			__nn.shot('/tmp/p11_06_deck_monitor.ppm');
			pendingTap = { x: 480, y: 460 }; // close Deck Monitor
		}

		// 7 & 8. Capture Dark-Glass Game Menu Tab 0 (`09_game_menu`) & Tab 1 Options (`10_game_menu_options`)
		if (f === 80) __nn.shot('/tmp/p11_07_game_menu.ppm');
		if (f === 85) __nn.shot('/tmp/p11_08_game_menu_options.ppm');

		function safeResumeForInject() {
			if (!_status.paused) return;
			if (_status.event && typeof _status.event.switchToAuto === 'function') {
				_status.event.switchToAuto();
				return;
			}
			if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length > 0) {
				var lastN = ui.confirm.childNodes[ui.confirm.childNodes.length - 1];
				if (lastN && lastN.link === 'cancel') { globalThis.__nnClick.cancel(lastN); return; }
			}
			if (ui.controls && ui.controls[0] && ui.controls[0].childNodes && ui.controls[0].childNodes[0]) {
				ui.click.control.call(ui.controls[0].childNodes[0]);
				return;
			}
			game.resume();
		}

		// 9. Launch real Guanxing Parchment Scroll (`13_guanxing_move`)
		if (f === 92 && game.me && typeof game.me.chooseToMove === 'function') {
			var gCards = [
				game.createCard('wuzhong', 'heart', 8),
				game.createCard('sha', 'spade', 13),
				game.createCard('shunshou', 'diamond', 4),
				game.createCard('shan', 'heart', 2),
				game.createCard('juedou', 'club', 1)
			].filter(Boolean);
			var nxt = game.me.chooseToMove('观星：请调整牌堆顶与牌堆底的牌序', true);
			nxt.set('list', [['置于牌堆顶', gCards.slice(0, 3)], ['置于牌堆底', gCards.slice(3)]]);
			safeResumeForInject();
		}
		if (f === 96) {
			__nn.shot('/tmp/p11_09_guanxing_scroll.ppm');
			// Confirm Guanxing via click on scroll confirm btn (x=104+296+67=467, y=24+375+21=420)
			pendingTap = { x: 467, y: 420 };
		}

		// 10. Launch real Zone Card Pick Parchment Scroll (`14_zone_cardpick`)
		if (f === 104 && game.me && game.players && game.players[1] && typeof game.me.choosePlayerCard === 'function') {
			var tgt = game.players[1];
			if (tgt.countCards('e') === 0) {
				tgt.$equip(game.createCard('qinglong', 'spade', 5));
				tgt.$equip(game.createCard('bagua', 'club', 2));
			}
			if (tgt.countCards('j') === 0) {
				tgt.addJudge(game.createCard('lebu', 'heart', 6));
			}
			game.me.choosePlayerCard(tgt, 'hej', '请选择目标的一张牌（顺手牵羊）', true);
			safeResumeForInject();
		}
		if (f === 108) {
			__nn.shot('/tmp/p11_10_zone_cardpick.ppm');
			if (errors > 0) throw new Error('Phase 11 visual test errors=' + errors);
			__nn.log('[PHASE11 PASS] Captured all 10 Ten-Year Shousha screens with 0 errors!');
			__nn.quit();
		}
	};
})();
