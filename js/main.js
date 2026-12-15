/* ============================================
 * Main App Controller
 * メインアプリケーションコントローラー
 * ============================================ */

// DOM要素取得のヘルパー関数
const EL = id => document.getElementById(id);

// 保存を拒否された場合も、このページを開いている間は変更を使う。
const temporarySettings = new Map();
function readSetting(key){
  if(temporarySettings.has(key)) return temporarySettings.get(key);
  try{ return localStorage.getItem(key); }catch{ return null; }
}
function writeSetting(key, value){
  try{
    localStorage.setItem(key, value);
    temporarySettings.delete(key);
    return true;
  }catch{
    temporarySettings.set(key, value);
    return false;
  }
}

function clearResults(){
  EL('output').value = '';
  EL('share-url').value = '';
  EL('hint-note').textContent = '';
}

// グローバル状態管理オブジェクト
const State = {
  emojiSets: {},                // 読み込んだ絵文字セット一覧（キー: id）
  currentSetId: null,           // 現在選択中の絵文字セットID
  currentMode: 'caesar',        // 現在の変換モード
  mapping26: null,              // 現在のA-Z→絵文字マッピング（{A:emoji,...}）
  practice: {                   // 練習モードの統計
    correct: 0,                 // 正答数
    total: 0,                   // 総出題数
    times: [],                  // 各問題の回答時間（ミリ秒）
    start: null                 // 現在の問題の開始時刻
  },
  currentLang: 'ja'             // 現在の表示言語
};

/* ============================================
 * 絵文字セット管理
 * ============================================ */

/**
 * 絵文字セットをJSONファイルから読み込み、UIに反映
 */
function loadEmojiSets(){
  // js/emoji-sets.js がスクリプトとして読み込む（fetch だと file:// で開けない）
  const sets = globalThis.EmojiSets || [];
  // 配列をオブジェクトに変換（id をキーに）
  State.emojiSets = sets.reduce((a,s)=> (a[s.id]=s, a), {});

  // セレクトボックスに選択肢を追加
  const sel = EL('emoji-set');
  sel.innerHTML = '';
  Object.values(State.emojiSets).forEach(set=>{
    const opt = document.createElement('option');
    opt.value = set.id;
    opt.textContent = `${set.name} (${set.items.length})`;
    sel.appendChild(opt);
  });

  // デフォルトで最初のセットを選択
  State.currentSetId = Object.keys(State.emojiSets)[0];
  sel.value = State.currentSetId;
  updatePreview();
  rebuildMappingFromSet();
}

/**
 * 絵文字セットのプレビューを更新（最初の12個を表示）
 */
function updatePreview(){
  const set = State.emojiSets[State.currentSetId];
  EL('emoji-preview').textContent = set.items.slice(0,12).join(' ') + (set.items.length>12?' …':'');
}

/**
 * 選択中の絵文字セットからA-Z→絵文字マッピングを構築
 */
function rebuildMappingFromSet(){
  const set = State.emojiSets[State.currentSetId];
  const items = set.items.slice(0,26); // 26個のみ使用
  const map = {};
  for(let i=0;i<26;i++){
    // A=65 から順に割り当て
    map[String.fromCharCode(65+i)] = items[i] || '❔';
  }
  State.mapping26 = map;
  renderVisualizerGrid(); // 対応表タブも更新
}

/* ============================================
 * タブナビゲーション
 * ============================================ */

/**
 * タブを切り替える
 * @param {string} tab - タブ名（transform, visualizer, practice, learn, settings）
 */
function switchTab(tab, focus){
  // タブボタンのアクティブ状態を更新
  document.querySelectorAll('.tab').forEach(b=>{
    const on = b.dataset.tab===tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    // 選んでいるタブだけが Tab キーの順路に入る（WAI-ARIA の tabs パターン）
    b.setAttribute('tabindex', on ? '0' : '-1');
    if(on && focus) b.focus();
  });
  // タブパネルの表示/非表示を切り替え
  document.querySelectorAll('.tab-panel').forEach(p=>{
    p.classList.toggle('active', p.id === `tab-${tab}`);
  });
}

/**
 * タブを矢印キー・Home・End で動かす
 * @param {KeyboardEvent} e
 */
function onTabKeydown(e){
  const tabs = [...document.querySelectorAll('.tab')];
  const i = tabs.indexOf(e.currentTarget);
  if(i < 0) return;
  let next = null;
  if(e.key === 'ArrowRight') next = (i + 1) % tabs.length;
  else if(e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
  else if(e.key === 'Home') next = 0;
  else if(e.key === 'End') next = tabs.length - 1;
  if(next === null) return;
  e.preventDefault();
  switchTab(tabs[next].dataset.tab, true);
}

/* ============================================
 * モード別オプション UI
 * ============================================ */

/**
 * 選択されたモードに応じてオプションUIを動的生成
 */
function mountModeOptions(){
  const container = EL('mode-options');
  const mode = EL('mode').value;
  State.currentMode = mode;
  container.innerHTML = '';

  // モードに応じて絵文字セット選択の表示/非表示を切り替え
  const emojiSetRow = document.querySelector('.emoji-set-row');
  const needsEmojiSet = mode === 'caesar' || mode === 'vigenere';
  if(emojiSetRow) {
    emojiSetRow.style.display = needsEmojiSet ? 'flex' : 'none';
  }

  // Caesar: シフト値入力
  if(mode==='caesar'){
    container.innerHTML = `
      <div class="row">
        <label for="opt-shift">
          <span data-i18n="mode.shift">シフト</span>
          <button type="button" class="help-icon" aria-label="${t('ui.help')}" data-tooltip="${t('mode.shift_help')}">?</button>
        </label>
        <input id="opt-shift" type="number" min="0" max="25" value="3"/>
      </div>`;
  }
  // Vigenère: 鍵文字列入力
  else if(mode==='vigenere'){
    container.innerHTML = `
      <div class="row">
        <label for="opt-key">
          <span data-i18n="mode.key">鍵（英字）</span>
          <button type="button" class="help-icon" aria-label="${t('ui.help')}" data-tooltip="${t('mode.key_help')}">?</button>
        </label>
        <input id="opt-key" type="text" value="LEMON"/>
      </div>`;
  }
  // Morse: 符号表（欧文／和文）を選ぶ
  else if(mode==='morse'){
    container.innerHTML = `
      <div class="row">
        <label for="opt-morse-variant">
          <span data-i18n="mode.morse_variant">符号表</span>
          <button type="button" class="help-icon" aria-label="${t('ui.help')}" data-tooltip="${t('mode.morse_variant_help')}">?</button>
        </label>
        <select id="opt-morse-variant">
          <option value="international" data-i18n="mode.morse_intl">欧文（ITU-R M.1677-1）</option>
          <option value="wabun" data-i18n="mode.morse_wabun">和文（無線局運用規則 別表第一号）</option>
        </select>
      </div>`;
  }
  // Binary: チャンク区切り選択
  else if(mode==='binary'){
    container.innerHTML = `
      <div class="row">
        <label for="opt-bin-chunk">
          <span data-i18n="mode.bin_chunk">チャンク区切り</span>
          <button type="button" class="help-icon" aria-label="${t('ui.help')}" data-tooltip="${t('mode.bin_chunk_help')}">?</button>
        </label>
        <select id="opt-bin-chunk">
          <option value="8">8</option>
          <option value="4">4</option>
          <option value="none" data-i18n="mode.chunk_none">なし</option>
        </select>
      </div>`;
  }
  // Hex: チャンク区切り選択
  else if(mode==='hex'){
    container.innerHTML = `
      <div class="row">
        <label for="opt-hex-chunk">
          <span data-i18n="mode.hex_chunk">チャンク区切り</span>
          <button type="button" class="help-icon" aria-label="${t('ui.help')}" data-tooltip="${t('mode.hex_chunk_help')}">?</button>
        </label>
        <select id="opt-hex-chunk">
          <option value="2">2</option>
          <option value="none" data-i18n="mode.chunk_none">なし</option>
        </select>
      </div>`;
  }
  // Bytes: チャンク区切り選択
  else if(mode==='bytes'){
    container.innerHTML = `
      <div class="note" data-i18n="mode.bytes_note">UTF-8のバイト1つを絵文字1つに置き換えます。256個の絵文字を使うので、日本語でも数字でも記号でも通ります。</div>
      <div class="row">
        <label for="opt-byte-chunk">
          <span data-i18n="mode.byte_chunk">チャンク区切り</span>
          <button type="button" class="help-icon" aria-label="${t('ui.help')}" data-tooltip="${t('mode.byte_chunk_help')}">?</button>
        </label>
        <select id="opt-byte-chunk">
          <option value="none" data-i18n="mode.chunk_none">なし</option>
          <option value="4">4</option>
          <option value="8">8</option>
        </select>
      </div>`;
  }
  // Custom: localStorageから読み込み
  else if(mode==='custom'){
    container.innerHTML = `<div class="note" data-i18n="mode.custom_note">設定タブで作成した Custom Map を使用します（A–Z → 絵文字）。</div>`;
    const saved = readSetting('cet.custommap');
    if(saved){
      // 壊れた値が入っていても画面全体を止めない（custommap.js と同じ扱い）
      try{
        const map = JSON.parse(saved);
        if(CustomMap.validate(map)) rebuildMappingFromSet();
        else State.mapping26 = map;
      }catch(e){
        rebuildMappingFromSet();
      }
      renderVisualizerGrid();
    }
  }

  // 動的生成された要素にも翻訳を適用
  applyTranslations();
}

/* ============================================
 * UI フィードバック
 * ============================================ */

/**
 * トースト通知を表示（3秒後に自動消去）
 * @param {string} message - 表示するメッセージ
 */
function showToast(message){
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  document.body.appendChild(toast);
  setTimeout(()=>{
    toast.remove();
  }, 3000);
}

/* ============================================
 * 入力正規化
 * ============================================ */

/**
 * 入力テキストをオプションに応じて正規化
 * @param {string} str - 入力文字列
 * @returns {string} 正規化された文字列
 */
/**
 * シフト量を 0–25 に収める
 * number入力には「-5」や空も入りうるので、負の数も NaN も吸収する
 * @param {string|number} value
 * @returns {number} 0–25
 */
function normalizeShift(value){
  const n = parseInt(value, 10);
  if(!Number.isFinite(n)) return 0;
  return ((n % 26) + 26) % 26;
}

/**
 * クリップボードへ書き、成否を知らせる
 * @param {string} text
 * @param {string} okMessage
 */
function copyText(text, okMessage){
  if(!text) return;
  if(!navigator.clipboard){
    showToast(t('toast.copy_unavailable'));
    return;
  }
  navigator.clipboard.writeText(text)
    .then(()=> showToast(okMessage))
    .catch(()=> showToast(t('toast.copy_failed')));
}

function normalizeInput(str){
  if(EL('uppercase').checked) str = str.toUpperCase();        // 大文字化
  if(!EL('keep-spaces').checked) str = str.replace(/\s+/g,''); // スペース削除
  if(!EL('keep-punct').checked) str = str.replace(/[^A-Za-z0-9\s]/g,''); // 記号削除（大文字化OFFでも小文字を残す）
  return str.normalize('NFC'); // Unicode正規化
}

/* ============================================
 * エンコード/デコード処理
 * ============================================ */

/** いま選ばれているバイトモードのチャンク区切り */
function byteChunk(){
  const el = document.getElementById('opt-byte-chunk');
  return el ? el.value : 'none';
}

/** いま選ばれているモールスの符号表 */
function morseVariant(){
  const el = document.getElementById('opt-morse-variant');
  return (el && el.value === 'wabun') ? 'wabun' : 'international';
}

/**
 * 符号表に無くて落とした文字を知らせる
 * 黙って消すと「変換できた」と誤解されるため
 * @param {string[]} dropped
 */
function noteDropped(dropped){
  if(!dropped || !dropped.length) return;
  const uniq = [...new Set(dropped)].slice(0, 12).join(' ');
  showToast(t('toast.morse_dropped', { chars: uniq, count: dropped.length }));
}

/**
 * 符号表に無かった符号を知らせる
 * @param {string[]} unknown
 */
function noteUnknown(unknown){
  if(!unknown || !unknown.length) return;
  showToast(t('toast.morse_unknown', { count: unknown.length }));
}

/**
 * 現在のモードとオプションに応じてエンコード実行
 */
function encodeCurrent(){
  const mode = State.currentMode;
  const input = EL('input').value;
  const set = State.mapping26;
  let out='', hint='';

  if(mode==='caesar'){
    const shift = normalizeShift(EL('opt-shift').value);
    out = Caesar.encodeToEmoji(normalizeInput(input), shift, set);
    hint = `Caesar / shift=${shift}`;
  }else if(mode==='vigenere'){
    const key = (EL('opt-key').value||'').replace(/[^A-Za-z]/g,'').toUpperCase();
    out = Vigenere.encodeToEmoji(normalizeInput(input), key, set);
    hint = `Vigenère / key=${key}`;
  }else if(mode==='morse'){
    const variant = morseVariant();
    // 和文は大文字化・記号削除の対象にしないので、整形せずそのまま渡す
    const src = (variant==='wabun') ? input : normalizeInput(input);
    const r = Morse.encode(src, variant);
    out = r.emoji;
    hint = t('hint.morse_encode', { variant: t(`mode.morse_${variant==='wabun'?'wabun':'intl'}`) });
    noteDropped(r.dropped);
  }else if(mode==='binary'){
    const chunk = EL('opt-bin-chunk').value;
    out = BinaryHex.encodeBinaryToEmoji(input, chunk);
    hint = `Binary to Emoji`;
  }else if(mode==='hex'){
    const chunk = EL('opt-hex-chunk').value;
    out = BinaryHex.encodeHexToEmoji(input, chunk);
    hint = `Hex to Emoji`;
  }else if(mode==='bytes'){
    const chunk = byteChunk();
    const r = ByteCode.encode(input, chunk);
    out = r.emoji;
    hint = t('hint.bytes_encode', { bytes: r.bytes });
  }else if(mode==='custom'){
    out = Caesar.encodeToEmoji(normalizeInput(input), 0, State.mapping26);
    hint = `Custom Map`;
  }
  EL('output').value = out;
  EL('hint-note').textContent = hint;
}

/**
 * 現在のモードとオプションに応じてデコード実行
 */
function decodeCurrent(){
  const mode = State.currentMode;
  const input = EL('input').value;
  const set = State.mapping26;
  let out='', hint='';

  if(mode==='caesar'){
    const shift = normalizeShift(EL('opt-shift').value);
    out = Caesar.decodeFromEmoji(input, shift, set);
    hint = `Decode Caesar / shift=${shift}`;
  }else if(mode==='vigenere'){
    const key = (EL('opt-key').value||'').replace(/[^A-Za-z]/g,'').toUpperCase();
    out = Vigenere.decodeFromEmoji(input, key, set);
    hint = `Decode Vigenère / key=${key}`;
  }else if(mode==='morse'){
    const variant = morseVariant();
    const r = Morse.decode(input, variant);
    out = r.text;
    hint = t('hint.morse_decode', { variant: t(`mode.morse_${variant==='wabun'?'wabun':'intl'}`) });
    noteUnknown(r.unknown);
  }else if(mode==='binary'){
    out = BinaryHex.decodeBinaryFromEmoji(input);
    hint = `Emoji to Binary → Text`;
  }else if(mode==='hex'){
    out = BinaryHex.decodeHexFromEmoji(input);
    hint = `Emoji to Hex → Text`;
  }else if(mode==='bytes'){
    const r = ByteCode.decode(input);
    out = r.text;
    hint = t('hint.bytes_decode', { bytes: r.bytes });
    if(r.unknown.length) showToast(t('toast.bytes_unknown', { count: r.unknown.length }));
    if(!r.valid) showToast(t('toast.bytes_invalid'));
  }else if(mode==='custom'){
    out = Caesar.decodeFromEmoji(input, 0, State.mapping26);
    hint = `Decode with Custom Map`;
  }
  EL('output').value = out;
  EL('hint-note').textContent = hint;
}

/* ============================================
 * 対応表タブ（Visualizer）
 * ============================================ */

/**
 * A-Z → 絵文字の対応表をグリッド表示
 */
function renderVisualizerGrid(){
  const grid = EL('mapping-grid');
  grid.innerHTML='';
  const entries = Object.entries(State.mapping26);

  entries.forEach(([k,v])=>{
    const cell = document.createElement('div');
    cell.className='cell';
    cell.dataset.letter = k;
    // 値は JSON インポート由来の任意の文字列なので、HTML として組み立てない
    const kEl = document.createElement('span');
    kEl.className = 'k';
    kEl.textContent = k;
    const vEl = document.createElement('span');
    vEl.className = 'v';
    vEl.setAttribute('aria-label', k);
    vEl.textContent = v;
    cell.append(kEl, vEl);
    grid.appendChild(cell);
  });
}

/**
 * 入力されたテキストに含まれる文字を対応表でハイライト
 */
function highlightVisualizer(){
  // 既存のハイライトを削除
  document.querySelectorAll('#mapping-grid .cell').forEach(c=>c.classList.remove('highlight'));

  const str = (EL('viz-input').value||'').toUpperCase();
  for(const ch of str){
    if(/[A-Z]/.test(ch)){
      const cell = document.querySelector(`#mapping-grid .cell[data-letter="${ch}"]`);
      if(cell) cell.classList.add('highlight');
    }
  }
}

/**
 * モールス符号の対応表を表示
 */
function renderMorseTable(){
  const tbl = EL('morse-table');
  tbl.innerHTML='';
  const entries = Object.entries(Morse.MAP);

  entries.forEach(([ch, code])=>{
    const cell = document.createElement('div');
    const emo = Morse.morseToEmoji(code);
    cell.className='cell';
    cell.innerHTML = `<div class="k">${ch}</div><div class="v">${emo}</div>`;
    tbl.appendChild(cell);
  });
}

/* ============================================
 * 練習タブ（Practice）
 * ============================================ */

/**
 * 新しい練習問題を生成
 */
function newPractice(){
  const dir = EL('practice-direction').value; // text-to-emoji or emoji-to-text
  const mode = EL('practice-mode').value;
  State.practice.start = Date.now(); // 開始時刻記録

  // 問題文のプール
  const messages = ['ATTACK AT DAWN','HELLO WORLD','CRYPTO EMOJI','SECURITY','KNOWLEDGE','FREQUENCY'];
  const pick = messages[Math.floor(Math.random()*messages.length)];
  let question='', answer='';

  // モードが絵文字セットを使う場合はマッピングを再構築
  rebuildMappingFromSet();

  // モードごとに絵文字へ変換する（鍵やシフトは練習用に固定）
  const toEmoji = {
    caesar: (s)=> Caesar.encodeToEmoji(s, 3, State.mapping26),
    vigenere: (s)=> Vigenere.encodeToEmoji(s, 'LEMON', State.mapping26),
    morse: (s)=> Morse.encodeToEmoji(s, 'international'),
    binary: (s)=> BinaryHex.encodeBinaryToEmoji(s, '8'),
    hex: (s)=> BinaryHex.encodeHexToEmoji(s, '2'),
    bytes: (s)=> ByteCode.encode(s, 'none').emoji,
  }[mode];
  const emoji = toEmoji ? toEmoji(pick) : pick;

  // ラベルどおりに出す。「テキスト → 絵文字」なら問題がテキストで、答えが絵文字
  question = (dir==='text-to-emoji') ? pick : emoji;
  answer   = (dir==='text-to-emoji') ? emoji : pick;

  // UIに反映
  EL('practice-question').textContent = question;
  EL('practice-answer').value = '';
  EL('practice-answer').dataset.correct = answer; // 正解をデータ属性に保存
  EL('practice-result').textContent = t('practice.prompt');
}

/**
 * 練習問題の回答を判定
 */
function checkPractice(){
  const given = EL('practice-answer').value.trim().toUpperCase();
  const correct = (EL('practice-answer').dataset.correct||'').trim().toUpperCase();
  const ok = given === correct;

  // 統計更新
  State.practice.total++;
  if(ok) State.practice.correct++;
  const dt = Date.now() - (State.practice.start||Date.now());
  State.practice.times.push(dt);

  // 結果表示
  EL('practice-result').textContent = ok ? t('practice.correct') : t('practice.incorrect') + correct;

  // 統計表示更新
  EL('stat-correct').textContent = State.practice.correct;
  EL('stat-total').textContent = State.practice.total;
  const acc = State.practice.total? Math.round(State.practice.correct/State.practice.total*100):0;
  EL('stat-acc').textContent = `${acc}%`;
  const avg = State.practice.times.length ? Math.round(State.practice.times.reduce((a,b)=>a+b,0)/State.practice.times.length) : 0;
  EL('stat-avg').textContent = avg ? `${(avg/1000).toFixed(2)}s` : '-';
}

/* ============================================
 * URL 共有機能
 * ============================================ */

/**
 * 現在の設定を含む共有URLを生成
 */
function updateShareURL(){
  const params = new URLSearchParams();

  // 共通パラメーター
  params.set('mode', EL('mode').value);
  params.set('set', EL('emoji-set').value);
  params.set('keepS', EL('keep-spaces').checked ? '1':'0');
  params.set('keepP', EL('keep-punct').checked ? '1':'0');
  params.set('up', EL('uppercase').checked ? '1':'0');

  // 入力テキスト（512文字未満のみ）
  const input = EL('input').value;
  // URLSearchParams が自分でエスケープするので、手でエスケープし直さない（二重になる）
  if(input && input.length<512) params.set('in', input);

  // モード別パラメーター
  if(State.currentMode==='caesar'){
    params.set('shift', EL('opt-shift').value);
  }else if(State.currentMode==='vigenere'){
    params.set('key', (EL('opt-key').value||'').toUpperCase());
  }else if(State.currentMode==='morse'){
    params.set('mvar', morseVariant());
  }else if(State.currentMode==='binary'){
    params.set('bchunk', EL('opt-bin-chunk').value);
  }else if(State.currentMode==='hex'){
    params.set('hchunk', EL('opt-hex-chunk').value);
  }else if(State.currentMode==='bytes'){
    params.set('ychunk', byteChunk());
  }else if(State.currentMode==='custom'){
    // カスタムマップそのものを載せる（A–Z の順に26個つなげるだけ）
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    if(letters.every((L)=>State.mapping26[L])){
      params.set('cmap', letters.map((L)=>State.mapping26[L]).join(''));
    }
  }

  // file: で開いた場合は端末内のパスを共有しない。
  const base = location.protocol === 'file:'
    ? 'https://ipusiron.github.io/crypto-emoji-translator/'
    : location.origin + location.pathname;
  EL('share-url').value = base + '?' + params.toString();
}

/* ============================================
 * Crack Tab - 鍵を知らずに読む（解読演習）
 * ============================================
 *
 * 座学で「絵文字にしても頻度分布は残る」と説いていることを、
 * 読み手が自分の手で確かめるための画面。計算は js/modes/cryptanalysis.js にある。
 */

// 絵文字 → A–Z の割り当て。利用者が手で動かす
let crackAssignment = Object.create(null);

/** 解読タブの入力 */
function crackCipher(){
  return EL('crack-input').value || '';
}

/** 頻度の一覧を描く（棒の長さで多さを示す） */
function renderCrackFrequency(){
  const box = EL('crack-freq');
  box.replaceChildren();
  const { ranked, total } = Cryptanalysis.frequency(crackCipher());
  if(!total){
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = t('crack.need_input');
    box.append(p);
    return;
  }
  const max = ranked[0].count;
  for(const r of ranked){
    const row = document.createElement('div');
    row.className = 'freq-row';

    const sym = document.createElement('span');
    sym.className = 'freq-symbol';
    sym.textContent = r.symbol;
    row.append(sym);

    const bar = document.createElement('span');
    bar.className = 'freq-bar';
    bar.style.width = `${Math.round((r.count / max) * 100)}%`;
    const barWrap = document.createElement('span');
    barWrap.className = 'freq-bar-wrap';
    barWrap.append(bar);
    row.append(barWrap);

    const num = document.createElement('span');
    num.className = 'freq-count';
    num.textContent = t('crack.freq_count', { count: r.count, percent: r.percent.toFixed(1) });
    row.append(num);

    // 割り当て欄（A–Z と「未割り当て」）
    const sel = document.createElement('select');
    sel.className = 'freq-assign';
    sel.setAttribute('aria-label', t('crack.assign_label', { symbol: r.symbol }));
    const none = document.createElement('option');
    none.value = '';
    none.textContent = '—';
    sel.append(none);
    for(const L of Cryptanalysis.LETTERS){
      const o = document.createElement('option');
      o.value = L;
      o.textContent = L;
      sel.append(o);
    }
    sel.value = crackAssignment[r.symbol] || '';
    sel.addEventListener('change', ()=>{
      if(sel.value) crackAssignment[r.symbol] = sel.value;
      else delete crackAssignment[r.symbol];
      renderCrackPlain();
      markCrackConflicts();
    });
    row.append(sel);
    box.append(row);
  }
  markCrackConflicts();
}

/** 同じ文字に2つ以上の絵文字が当たっていたら印をつける */
function markCrackConflicts(){
  const { duplicated } = Cryptanalysis.validate(crackAssignment);
  const warn = EL('crack-warn');
  for(const sel of document.querySelectorAll('#crack-freq .freq-assign')){
    sel.classList.toggle('conflict', !!sel.value && duplicated.includes(sel.value));
  }
  if(duplicated.length){
    warn.textContent = t('crack.conflict', { letters: duplicated.join(' ') });
    warn.hidden = false;
  }else{
    warn.hidden = true;
  }
}

/** いまの割り当てで読める範囲を出す */
function renderCrackPlain(){
  const cipher = crackCipher();
  const { text, solved, total } = Cryptanalysis.apply(cipher, crackAssignment);
  EL('crack-plain').textContent = text;
  renderCrackDifficulty(total);
  const lk = Cryptanalysis.likelihood(cipher, crackAssignment);
  EL('crack-stats').textContent = total
    ? t('crack.stats', { solved, total, score: (lk.score * 100).toFixed(0) })
    : '';
}

/**
 * いまの暗号文が、どれくらいの長さなら鍵が1つに決まるかの目安を出す
 * @param {number} length - 暗号文の記号数
 */
function renderCrackDifficulty(length){
  const el = document.getElementById('crack-difficulty');
  if(!el) return;
  if(!length){ el.textContent = ''; return; }
  const u = Cryptanalysis.unicityDistance('substitution');
  const ratio = length / u.distance;
  el.textContent = t('crack.difficulty', {
    length,
    keyspace: u.keyspace,
    bits: u.keyBits.toFixed(0),
    need: Math.ceil(u.distance),
    verdict: t(ratio >= 2 ? 'crack.verdict_enough'
      : ratio >= 1 ? 'crack.verdict_borderline'
      : 'crack.verdict_short'),
  });
}

/** クリブを当てはめられる位置を探して並べる */
function renderCrackCrib(){
  const box = EL('crack-crib-result');
  box.replaceChildren();
  const cipher = crackCipher();
  const crib = EL('crack-crib').value || '';
  const hits = Cryptanalysis.cribPositions(cipher, crib);
  if(!hits.length){
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = t('crack.crib_none');
    box.append(p);
    return;
  }
  const head = document.createElement('p');
  head.className = 'muted';
  head.textContent = t('crack.crib_found', { count: hits.length });
  box.append(head);

  const symbols = Graphemes.split(cipher).filter((g)=>g.trim()!=='');
  for(const hit of hits.slice(0, 30)){
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'secondary crib-hit';
    const run = symbols.slice(hit.index, hit.index + Object.keys(hit.assignment).length + 3).join('');
    btn.textContent = t('crack.crib_apply', { index: hit.index + 1, run: run.slice(0, 12) });
    btn.addEventListener('click', ()=>{
      Object.assign(crackAssignment, hit.assignment);
      renderCrackFrequency();
      renderCrackPlain();
    });
    box.append(btn);
  }
}

/** 解読タブのボタンをつなぐ */
function initCrackTab(){
  if(!document.getElementById('crack-input')) return;

  EL('crack-analyze').addEventListener('click', ()=>{
    renderCrackFrequency();
    renderCrackPlain();
  });

  EL('crack-guess').addEventListener('click', ()=>{
    crackAssignment = Cryptanalysis.guessByFrequency(crackCipher());
    renderCrackFrequency();
    renderCrackPlain();
    showToast(t('toast.crack_guessed'));
  });

  EL('crack-clear').addEventListener('click', ()=>{
    crackAssignment = Object.create(null);
    renderCrackFrequency();
    renderCrackPlain();
  });

  EL('crack-sample').addEventListener('click', ()=>{
    // 例文は、いま選ばれている絵文字セットでシーザー暗号にしたもの（鍵は見せない）
    rebuildMappingFromSet();
    const shift = 7;
    const sample = t('crack.sample_text');
    EL('crack-input').value = Caesar.encodeToEmoji(sample.toUpperCase().replace(/[^A-Z ]/g,''), shift, State.mapping26);
    crackAssignment = Object.create(null);
    renderCrackFrequency();
    renderCrackPlain();
    EL('crack-crib').value = t('crack.sample_crib');
    renderCrackCrib();
  });

  EL('crack-find').addEventListener('click', renderCrackCrib);
  EL('crack-input').addEventListener('input', ()=>{
    crackAssignment = Object.create(null);
  });
}

/* ============================================
 * Diagnose Tab - 置換表の点検
 * ============================================ */

/**
 * この画面で絵文字を白黒に落としたとき、見分けがつかない組を探す
 * 見た目は環境で変わるので、**いまこのブラウザーでの話**であることを画面で断る
 * @param {Object<string,string>} map
 * @returns {Array<{a:string, b:string, emojiA:string, emojiB:string, diff:number}>}
 */
function findLookAlikes(map){
  const SIZE = 24;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if(!ctx) return [];
  ctx.font = `${SIZE - 4}px sans-serif`;
  ctx.textBaseline = 'top';

  // 絵文字ごとに、白黒の濃さの並びを取る
  const shapes = {};
  for(const [L, emoji] of Object.entries(map)){
    if(!emoji) continue;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.fillText(emoji, 0, 0);
    const d = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const gray = new Float32Array(SIZE * SIZE);
    for(let i = 0; i < gray.length; i++){
      const o = i * 4;
      const a = d[o + 3] / 255;
      // 透明なところは白とみなす
      gray[i] = a * (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) + (1 - a) * 255;
    }
    shapes[L] = gray;
  }

  const letters = Object.keys(shapes);
  const out = [];
  for(let i = 0; i < letters.length; i++){
    for(let j = i + 1; j < letters.length; j++){
      const a = shapes[letters[i]];
      const b = shapes[letters[j]];
      let sum = 0;
      for(let k = 0; k < a.length; k++) sum += Math.abs(a[k] - b[k]);
      const diff = sum / a.length; // 0〜255。小さいほど似ている
      if(diff < 12){
        out.push({ a: letters[i], b: letters[j], emojiA: map[letters[i]], emojiB: map[letters[j]], diff });
      }
    }
  }
  return out.sort((x, y) => x.diff - y.diff).slice(0, 12);
}

/** 点検の結果を描く */
function renderDiagnose(){
  const box = EL('diag-result');
  box.replaceChildren();
  rebuildMappingFromSet();
  const map = State.mapping26;
  const { issues, ok, checked } = Diagnose.check(map);

  const head = document.createElement('p');
  head.className = 'muted';
  head.textContent = t('diag.checked', { count: checked });
  box.append(head);

  if(ok && !issues.length){
    const p = document.createElement('p');
    p.className = 'note success';
    p.textContent = t('diag.clean');
    box.append(p);
  }

  for(const issue of issues){
    const p = document.createElement('p');
    p.className = `note ${issue.level === 'error' ? 'error' : 'warning'}`;
    const title = document.createElement('strong');
    title.textContent = t(`diag.kind_${issue.kind}`);
    p.append(title, document.createTextNode(' '));
    p.append(document.createTextNode(t('diag.letters', { letters: issue.letters.join(' ') })));
    const detail = document.createElement('div');
    detail.className = 'diag-detail';
    detail.textContent = issue.detail;
    p.append(detail);
    box.append(p);
  }

  // 白黒にしたときに見分けにくい組
  const alike = findLookAlikes(map);
  const p = document.createElement('p');
  p.className = alike.length ? 'note warning' : 'note';
  if(alike.length){
    const title = document.createElement('strong');
    title.textContent = t('diag.kind_lookAlike');
    p.append(title, document.createTextNode(' '));
    p.append(document.createTextNode(alike.map((x) => `${x.a}${x.emojiA}／${x.b}${x.emojiB}`).join('  ')));
  }else{
    p.textContent = t('diag.lookAlike_none');
  }
  box.append(p);

  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = t('diag.env_note');
  box.append(note);
}

/* ============================================
 * Hidden Channel - 見えない文字を調べる
 * ============================================ */

/** 調べた結果を描く */
function renderHiddenScan(){
  const box = EL('hidden-result');
  box.replaceChildren();
  const text = EL('hidden-input').value || '';
  if(!text){
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = t('hidden.need_input');
    box.append(p);
    return;
  }
  const r = HiddenChannel.scan(text);

  const head = document.createElement('p');
  head.className = r.total ? 'note warning' : 'note success';
  head.textContent = r.total
    ? t('hidden.found', { count: r.total })
    : t('hidden.none');
  box.append(head);
  if(!r.total) return;

  const list = document.createElement('ul');
  for(const [kind, count] of Object.entries(r.counts)){
    if(!count) continue;
    const li = document.createElement('li');
    li.textContent = t(`hidden.kind_${kind}`, { count });
    list.append(li);
  }
  box.append(list);

  const visible = document.createElement('p');
  visible.textContent = t('hidden.visible', { text: r.cleaned });
  box.append(visible);

  // 仕込まれたバイト列として読んでみる
  const pay = HiddenChannel.extractPayload(text);
  if(pay.bytes.length){
    const p = document.createElement('p');
    p.className = 'note';
    const title = document.createElement('strong');
    title.textContent = t('hidden.payload_title');
    p.append(title);
    const body = document.createElement('div');
    body.className = 'mono';
    body.textContent = pay.valid && pay.text.trim()
      ? pay.text
      : t('hidden.payload_unreadable', { bytes: pay.bytes.length });
    p.append(body);
    if(pay.usedPresentationSelector){
      const warn = document.createElement('div');
      warn.className = 'muted';
      warn.textContent = t('hidden.payload_ambiguous');
      p.append(warn);
    }
    box.append(p);
  }
}

/** 見えない文字の画面をつなぐ */
function initHiddenTab(){
  if(!document.getElementById('hidden-input')) return;
  EL('hidden-scan').addEventListener('click', renderHiddenScan);
  EL('hidden-strip').addEventListener('click', ()=>{
    EL('hidden-input').value = HiddenChannel.strip(EL('hidden-input').value || '');
    renderHiddenScan();
  });
  EL('hidden-demo').addEventListener('click', ()=>{
    EL('hidden-input').value = HiddenChannel.embed('😀', t('hidden.demo_secret'));
    renderHiddenScan();
  });
}

/**
 * URLパラメーターから設定を復元
 */
function applyParams(){
  const qs = new URLSearchParams(location.search);

  // モード設定
  const mode = qs.get('mode'); if(mode) EL('mode').value = mode;

  // 絵文字セット設定
  const set = qs.get('set');
  if(set && State.emojiSets[set]){
    EL('emoji-set').value=set;
    State.currentSetId=set;
    updatePreview();
    rebuildMappingFromSet();
  }

  // オプション設定
  const keepS = qs.get('keepS'); if(keepS) EL('keep-spaces').checked = keepS==='1';
  const keepP = qs.get('keepP'); if(keepP) EL('keep-punct').checked = keepP==='1';
  const up = qs.get('up'); if(up) EL('uppercase').checked = up==='1';
  const input = qs.get('in'); if(input) EL('input').value = input;

  // モード別オプションを表示
  mountModeOptions();

  // モード別パラメーター
  if(mode==='caesar'){
    const sh = qs.get('shift'); if(sh) EL('opt-shift').value = sh;
  }else if(mode==='morse'){
    const mv = qs.get('mvar');
    if(mv && EL('opt-morse-variant')) EL('opt-morse-variant').value = mv;
  }else if(mode==='vigenere'){
    const k = qs.get('key'); if(k) EL('opt-key').value = k;
  }else if(mode==='binary'){
    const b = qs.get('bchunk'); if(b) EL('opt-bin-chunk').value=b;
  }else if(mode==='hex'){
    const h = qs.get('hchunk'); if(h) EL('opt-hex-chunk').value=h;
  }else if(mode==='bytes'){
    const y = qs.get('ychunk');
    if(y && EL('opt-byte-chunk')) EL('opt-byte-chunk').value=y;
  }else if(mode==='custom'){
    const cm = qs.get('cmap');
    if(cm){
      const parts = Graphemes.split(cm);
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
      if(parts.length === 26 && new Set(parts).size === 26){
        const map = {};
        letters.forEach((L,i)=>{ map[L] = parts[i]; });
        State.mapping26 = map;
        renderVisualizerGrid();
      }else{
        showToast(t('toast.cmap_invalid', { count: parts.length }));
      }
    }
  }
}

/* ============================================
 * イベントリスナー登録
 * ============================================ */
document.addEventListener('DOMContentLoaded', ()=>{
  // タブ切り替え
  document.querySelectorAll('.tab').forEach(b=>{
    b.addEventListener('click',()=>switchTab(b.dataset.tab));
    b.addEventListener('keydown', onTabKeydown);
  });

  // 初期化処理
  loadEmojiSets();
  renderMorseTable();
  mountModeOptions();
  applyParams(); // URLパラメーターがあれば復元

  // 変換タブのイベント
  EL('tab-transform').addEventListener('input', clearResults);
  EL('emoji-set').addEventListener('change', e=>{
    State.currentSetId = e.target.value;
    updatePreview();
    rebuildMappingFromSet();
  });
  EL('mode').addEventListener('change', mountModeOptions);
  EL('btn-encode').addEventListener('click', encodeCurrent);
  EL('btn-decode').addEventListener('click', decodeCurrent);
  EL('btn-clear').addEventListener('click', ()=>{
    EL('input').value='';
    clearResults();
  });

  // コピー機能（失敗したら失敗したと知らせる）
  EL('btn-copy-output').addEventListener('click', ()=>{
    copyText(EL('output').value||'', t('toast.copied'));
  });
  EL('btn-share').addEventListener('click', updateShareURL);
  EL('btn-copy-url').addEventListener('click', ()=>{
    copyText(EL('share-url').value||'', t('toast.url_copied'));
  });

  // 対応表タブのイベント
  EL('viz-highlight').addEventListener('click', highlightVisualizer);

  // 練習タブのイベント
  EL('practice-new').addEventListener('click', newPractice);
  EL('practice-check').addEventListener('click', checkPractice);

  // テーマ設定
  EL('theme-default').addEventListener('change', ()=>{
    document.body.classList.remove('dark-mode', 'light-mode');
    writeSetting('cet.theme', 'default');
  });
  EL('dark-mode').addEventListener('change', ()=>{
    document.body.classList.remove('light-mode');
    document.body.classList.add('dark-mode');
    writeSetting('cet.theme', 'dark');
  });
  EL('light-mode').addEventListener('change', ()=>{
    document.body.classList.remove('dark-mode');
    document.body.classList.add('light-mode');
    writeSetting('cet.theme', 'light');
  });

  // 保存されたテーマを読み込み
  const savedTheme = readSetting('cet.theme');
  if(savedTheme === 'dark'){
    EL('dark-mode').checked = true;
    document.body.classList.add('dark-mode');
  }else if(savedTheme === 'light'){
    EL('light-mode').checked = true;
    document.body.classList.add('light-mode');
  }

  // 言語設定
  EL('lang-ja').addEventListener('change', ()=>{
    State.currentLang = 'ja';
    writeSetting('cet.lang', 'ja');
    applyTranslations();
  });
  EL('lang-en').addEventListener('change', ()=>{
    State.currentLang = 'en';
    writeSetting('cet.lang', 'en');
    applyTranslations();
  });

  // 保存された言語を読み込み
  const savedLang = readSetting('cet.lang');
  if(savedLang === 'en'){
    EL('lang-en').checked = true;
    State.currentLang = 'en';
    applyTranslations();
  }

  // 解読タブ
  initCrackTab();

  // 見えない文字を調べる
  initHiddenTab();

  // 置換表の点検
  if(document.getElementById('diag-run')){
    EL('diag-run').addEventListener('click', renderDiagnose);
  }

  // カスタムマップ初期化
  CustomMap.init();
});
