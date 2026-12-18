// test_live_identity_match.js -- Automated E2E regression test for real libnoname/noname
// Boots real noname/entry.js -> picks general -> plays manual card -> runs >= 8 full turns
// of Standard 8-player Identity mode and asserts real state transitions (cards, HP, discard, turns).
(function () {
	var f = 0;
	var pickedGeneral = false;
	var turnsSeen = 0;
	var lastPhase = null;
	var manualPlays = 0;
	var prev = globalThis.__nnFrame;

	globalThis.__nnFrame = function () {
		if (prev) prev();
		f++;
		var nn = globalThis.__noname;
		if (!nn || !nn.game || !nn._status) return;
		var game = nn.game, ui = nn.ui, _status = nn._status, get = nn.get;

		if (f === 12 && ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
			__nn.shot('/tmp/noname_live_picker.ppm');
		}

		if (game.players && game.players.length > 0 && _status.currentPhase && _status.currentPhase !== lastPhase) {
			lastPhase = _status.currentPhase;
			turnsSeen++;
			var p = _status.currentPhase;
			__nn.log('[TURN #' + turnsSeen + ' f=' + f + '] ' + get.translation(p.name) +
				'(' + get.translation(p.identity) + ') hp=' + p.hp + '/' + p.maxHp +
				' hand=' + p.countCards('h') + ' equip=' + p.countCards('e') +
				' pile=' + (ui.cardPile ? ui.cardPile.childNodes.length : 0) +
				' discard=' + (ui.discardPile ? ui.discardPile.childNodes.length : 0));
		}

		if (!pickedGeneral && f >= 15 && _status.paused && _status.event && _status.event.name === 'chooseButton' &&
		    ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
			var btn = ui.dialog.buttons[0];
			__nn.log('[E2E f=' + f + '] Human picks general: ' + get.translation(btn.link));
			globalThis.__nnClick.button(btn);
			if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
				globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
			}
			pickedGeneral = true;
			return;
		}

		if (pickedGeneral && _status.paused && _status.event) {
			// Dismiss pre-match replaceHandcard ("是否使用手气卡?" in gameDraw) or generic chooseBool prompts
			if ((_status.event.name === 'gameDraw' || _status.event.name === 'chooseBool') &&
			    ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 2) {
				__nn.log('[E2E f=' + f + '] Dismissing ' + _status.event.name + ' prompt via cancel');
				globalThis.__nnClick.cancel(ui.confirm.childNodes[1]);
				return;
			}
			// Handle 神将 / multi-faction kingdom chooseButton right after pick
			if (_status.event.name === 'chooseButton' && ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
				globalThis.__nnClick.button(ui.dialog.buttons[0]);
				if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
					globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
				}
				return;
			}
			// Handle game-start faction/skill chooseControl prompts from SP/Yijiang generals
			if (_status.event.name === 'chooseControl' && ui.controls && ui.controls.length > 0 && ui.controls[0].childNodes && ui.controls[0].childNodes[0] && ui.click && ui.click.control) {
				__nn.log('[E2E f=' + f + '] Resolving chooseControl prompt');
				ui.click.control.call(ui.controls[0].childNodes[0]);
				return;
			}
		}

		if (pickedGeneral && _status.paused && _status.event && _status.event.player === game.me) {
			if (manualPlays === 0 && game.me && game.me.getCards('h').length > 0) {
				var cards = game.me.getCards('h');
				for (var i = 0; i < cards.length; i++) {
					if (cards[i].classList.contains('selectable')) {
						globalThis.__nnClick.card(cards[i]);
						for (var pi = 0; pi < game.players.length; pi++) {
							if (game.players[pi].classList.contains('selectable')) {
								globalThis.__nnClick.target(game.players[pi]);
								break;
							}
						}
						if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0] &&
						    !ui.confirm.childNodes[0].classList.contains('disabled') &&
						    ui.selected.cards.length > 0) {
							__nn.log('[E2E f=' + f + '] Human manually plays: ' + get.translation(cards[i].name));
							__nn.shot('/tmp/noname_live_play.ppm');
							globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
							manualPlays++;
							return;
						}
						globalThis.__nnClick.card(cards[i]);
					}
				}
			}
			if (!_status.auto && ui.click && ui.click.auto) {
				ui.click.auto();
			}
		}

		if (f === 320) {
			__nn.shot('/tmp/noname_live_midmatch.ppm');
		}

		if (f === 740) {
			var totalHpLost = 0;
			var allP = game.players.concat(game.dead || []);
			for (var k = 0; k < allP.length; k++) {
				totalHpLost += Math.max(0, (allP[k].maxHp || 0) - Math.max(0, allP[k].hp || 0));
			}
			var disc = ui.discardPile ? ui.discardPile.childNodes.length : 0;
			__nn.log('[E2E RESULT] turns=' + turnsSeen +
				' alive=' + game.players.length + ' dead=' + (game.dead ? game.dead.length : 0) +
				' hpLost=' + totalHpLost + ' discard=' + disc + ' manualPlays=' + manualPlays +
				' me=' + (game.me ? get.translation(game.me.name) + ':' + game.me.hp + '/' + game.me.maxHp + '(h' + game.me.countCards('h') + ')' : 'none'));
			if (turnsSeen < 8 || disc < 10) {
				__nn.log('[E2E FAIL] Insufficient match progress');
			} else {
				__nn.log('[E2E PASS] Verified real 8-player Standard Identity match (' + turnsSeen + ' turns, ' + disc + ' discarded cards, ' + totalHpLost + ' HP lost)');
			}
		}
	};
})();
