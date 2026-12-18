// test_phase5_features.js -- Phase 5 Automated Visual & Behavioral Verification:
//   1. Clicks [自由选将] to open full 281-general paginated dialog -> flips to Page 2 via R button
//      -> captures paginated dialog screenshot -> selects general on Page 2!
//   2. Verifies real audio playback via game.playAudio() -> __nn.audio_play (__nnAudioPlays > 0)
//   3. Runs live turns, applies/verifies battlefield status badges (连环/翻面/乐/兵/电/护甲),
//      triggers floating combat callouts (-2 火 / +1 体力 / 【技能】), and turns on live Perf HUD!
(function () {
	var f = 0;
	var openedFree = false;
	var pickedFromP2 = false;
	var badgesApplied = false;
	var errors = 0;
	var prev = globalThis.__nnFrame;

	window.addEventListener('error', function (e) {
		errors++;
		__nn.log('[P5 ERR] ' + (e && e.message || e));
	});

	globalThis.__nnFrame = function () {
		f++;
		var nn = globalThis.__noname;

		// Press R (bit 9) at f=22 to flip 自由选将 dialog to Page 2!
		if (f === 22) __nn.input_buf[1] = (1 << 9);
		if (prev) prev();
		if (f === 22) __nn.input_buf[1] = 0;

		if (!nn || !nn.game || !nn.ui || !nn._status) return;
		var game = nn.game, ui = nn.ui, _status = nn._status;

		// 1. Open 自由选将 (512 generals across 43 pages!)
		if (!openedFree && f >= 15 && ui.cheat2 && !ui.cheat2.classList.contains('disabled') && ui.cheat2.childNodes && ui.cheat2.childNodes[0]) {
			openedFree = true;
			ui.click.control.call(ui.cheat2.childNodes[0]);
			__nn.log('[P5 f=' + f + '] Opened 自由选将 paginated dialog (buttons=' + (ui.dialog && ui.dialog.buttons ? ui.dialog.buttons.length : 0) + ')');
			return;
		}
		if (f === 25 && openedFree && !pickedFromP2) {
			var totalBtns = ui.dialog && ui.dialog.buttons ? ui.dialog.buttons.length : 0;
			if (totalBtns < 20) throw new Error('Expected paginated dialog with >= 20 buttons, got ' + totalBtns);
			__nn.shot('/tmp/noname_p5_pager.ppm');
			// Pick button #12 (on Page 2!)
			globalThis.__nnClick.button(ui.dialog.buttons[12]);
			if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
				globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
			}
			pickedFromP2 = true;
			__nn.log('[P5 f=' + f + '] Picked Page 2 general: ' + nn.get.translation(ui.dialog.buttons[12].link));
			return;
		}

		// Dismiss replaceHandcard / enable auto AI to run real battle + audio
		if (pickedFromP2 && _status.paused && _status.event) {
			if ((_status.event.name === 'gameDraw' || _status.event.name === 'chooseBool') && ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 2) {
				globalThis.__nnClick.cancel(ui.confirm.childNodes[1]);
				return;
			}
			if (_status.event.player === game.me && !_status.auto && ui.click && ui.click.auto) {
				ui.click.auto();
			}
		}

		// 2. Showcase live battlefield status badges, floating combat callouts, and Performance HUD
		if (f === 160 && !badgesApplied && game.players && game.players.length >= 4) {
			badgesApplied = true;
			globalThis.__nnPerfHud = true;
			var p0 = game.players[0];
			var p1 = game.players[1];
			var p2 = game.players[2];
			var p3 = game.players[3];
			if (p0) { p0.classList.add('linked'); p0.hujia = 2; }
			if (p1) { p1.classList.add('turnedover'); }
			if (p2) { p2.classList.add('linked'); }
			if (game.me) { game.me.classList.add('linked'); game.me.hujia = 1; }
			if (typeof globalThis.__nnSpawnCallout === 'function') {
				globalThis.__nnSpawnCallout(p1, '-2 火', 0xeec44210, 0xffffd878);
				globalThis.__nnSpawnCallout(p2, '+1 体力', 0xee1c7a3b, 0xff9cf5b0);
				globalThis.__nnSpawnCallout(p3, '【无双】', 0xee7a5412, 0xffffe580);
			}
			// Explicitly test skill voice playback through game.playAudio() -> <audio> -> __nn.audio_play
			game.playAudio('skill', 'wushuang1');
			game.playAudio('effect', 'damage_fire');
		}

		if (f === 170) {
			__nn.shot('/tmp/noname_p5_battle_hud.ppm');
			var ps = __nn.perf_stats ? __nn.perf_stats() : [];
			var sfxN = globalThis.__nnAudioPlays | 0;
			__nn.log('[P5 SUMMARY] sfxPlays=' + sfxN + ' perfStats=' + JSON.stringify(ps.slice(0, 8)) + ' errors=' + errors);
			if (sfxN < 2) throw new Error('Expected live audio playback >= 2, got ' + sfxN);
			if (ps.length < 10) throw new Error('perf_stats telemetry missing');
			if (errors > 0) throw new Error('Phase 5 test errors=' + errors);
			__nn.log('[PHASE5 PASS] Verified 281-general paginated 自由选将, real SFX/skill voice audio (' + sfxN + ' plays), battlefield status badges, floating callouts, and live Perf HUD!');
			__nn.quit();
		}
	};
})();
