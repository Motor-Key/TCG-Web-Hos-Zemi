// ==========================================
// ポータルサイト UI・タブ・カード検索・デッキビルダー
// ==========================================
(function() {
    let faqLoaded = false;

    function initPortal() {
        TCG.DeckStorage.init();
        renderDeckSelector();
        renderDeckList();
    }

    // タブ切り替え
    window.switchTab = function(tabId) {
        document.querySelectorAll('.page-section').forEach(section => section.classList.remove('active'));
        document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));

        const targetSection = document.getElementById('page-' + tabId);
        const targetTab = document.getElementById('tab-' + tabId);
        if (targetSection) targetSection.classList.add('active');
        if (targetTab) targetTab.classList.add('active');

        window.scrollTo({ top: 0, behavior: 'smooth' });

        if (tabId === 'faq' && !faqLoaded) loadFAQView();
        if (tabId === 'cards' && !TCG.CardDB.loaded) loadCardsView();

        if (tabId === 'deck') {
            if (!TCG.CardDB.loaded) loadCardsView();
            renderDeckSelector();
            renderDeckList();
        }
    };

    // カードデータ読み込み＆描画
    async function loadCardsView() {
        try {
            await TCG.CardDB.loadCards();
            renderCards(TCG.CardDB.list, 'cards-container', false);
            renderCards(TCG.CardDB.list, 'deck-cards-container', true);
            renderDeckList();
        } catch (error) {
            console.error('カード読み込みエラー:', error);
            const errHtml = '<p style="color:red; text-align:center; grid-column:1/-1;">カードデータの読み込みに失敗しました。</p>';
            document.getElementById('cards-container').innerHTML = errHtml;
            document.getElementById('deck-cards-container').innerHTML = errHtml;
        }
    }

    // カード検索＆絞り込み
    window.filterCards = function(targetContainerId) {
        const isDeckBuilder = targetContainerId === 'deck-cards-container';
        const keywordId = isDeckBuilder ? 'deckSearchKeyword' : 'searchKeyword';
        const colorId = isDeckBuilder ? 'deckSearchColor' : 'searchColor';

        const keyword = (document.getElementById(keywordId)?.value || '').toLowerCase();
        const colorFilter = document.getElementById(colorId)?.value || '';

        const filteredCards = TCG.CardDB.list.filter(card => {
            const matchKeyword = !keyword ||
                card.name.toLowerCase().includes(keyword) ||
                card.ruby.toLowerCase().includes(keyword) ||
                card.effect.toLowerCase().includes(keyword) ||
                card.type.toLowerCase().includes(keyword);
            const matchColor = !colorFilter || card.color.includes(colorFilter);
            return matchKeyword && matchColor;
        });

        renderCards(filteredCards, targetContainerId, isDeckBuilder);
    };

    function renderCards(cardsArray, containerId, isDeckBuilder) {
        const container = document.getElementById(containerId);
        if (!container) return;
        container.innerHTML = '';

        if (cardsArray.length === 0) {
            container.innerHTML = '<p style="grid-column: 1 / -1; text-align: center; color: #718096; padding: 40px;">条件に一致するカードが見つかりませんでした。</p>';
            return;
        }

        cardsArray.forEach(card => {
            const firstColorChar = card.color ? card.color.charAt(0) : '';
            const attrClass = TCG.CONFIG.COLOR_ATTR_CLASS[firstColorChar] || '';
            const displayEffect = TCG.CardDB.parseColorTags(card.effect);

            let statsHtml = '';
            if (card.powerRaw || card.damageRaw) {
                statsHtml = '<div class="card-stats">';
                if (card.powerRaw) statsHtml += `<div class="card-power">Pow: ${TCG.escapeHtml(card.powerRaw)}</div>`;
                if (card.damageRaw) statsHtml += `<div class="card-damage">Dmg: ${TCG.escapeHtml(card.damageRaw)}</div>`;
                statsHtml += '</div>';
            }

            const itemEl = document.createElement('div');
            itemEl.className = `card-item ${attrClass}`;
            if (isDeckBuilder) {
                itemEl.title = 'クリックでデッキに追加';
                itemEl.onclick = () => addToDeck(card.name);
            }

            itemEl.innerHTML = `
                <div class="card-header">
                    <div class="card-name-area">
                        <div class="card-ruby">${TCG.escapeHtml(card.ruby)}</div>
                        <h3 class="card-name" style="${isDeckBuilder ? 'font-size: 16px;' : ''}">${TCG.escapeHtml(card.name)}</h3>
                    </div>
                    <div class="card-cost" style="${isDeckBuilder ? 'width:32px; height:32px; font-size:18px;' : ''}">${TCG.escapeHtml(card.costRaw)}</div>
                </div>
                <div class="card-type" style="${isDeckBuilder ? 'font-size: 12px; margin-bottom:5px;' : ''}">${TCG.escapeHtml(card.type)}</div>
                <div class="card-effect" style="${isDeckBuilder ? 'font-size: 12px; min-height:40px;' : ''}">${displayEffect}</div>
                ${statsHtml}
            `;
            container.appendChild(itemEl);
        });
    }

    // ==========================================
    // 複数デッキ管理UI（フェーズ0）
    // ==========================================
    function renderDeckSelector() {
        const select = document.getElementById('deck-slot-select');
        if (!select) return;

        const decks = TCG.DeckStorage.getAllDecks();
        const active = TCG.DeckStorage.getActiveDeck();

        select.innerHTML = '';
        decks.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d.id;
            opt.textContent = `${d.name} (${d.cards.length}枚)`;
            if (d.id === active.id) opt.selected = true;
            select.appendChild(opt);
        });
    }

    window.onChangeDeckSlot = function() {
        const select = document.getElementById('deck-slot-select');
        if (!select) return;
        TCG.DeckStorage.setActiveDeck(select.value);
        renderDeckList();
    };

    window.createNewDeckSlot = function() {
        const defaultName = `マイデッキ${TCG.DeckStorage.getAllDecks().length + 1}`;
        const name = prompt('新しいデッキの名前を入力してください', defaultName);
        if (name === null) return;
        TCG.DeckStorage.createDeck(name);
        renderDeckSelector();
        renderDeckList();
    };

    window.renameCurrentDeckSlot = function() {
        const active = TCG.DeckStorage.getActiveDeck();
        const name = prompt('デッキ名を変更してください', active.name);
        if (name === null || !name.trim()) return;
        TCG.DeckStorage.renameDeck(active.id, name);
        renderDeckSelector();
        renderDeckList();
    };

    window.duplicateCurrentDeckSlot = function() {
        const active = TCG.DeckStorage.getActiveDeck();
        TCG.DeckStorage.duplicateDeck(active.id);
        renderDeckSelector();
        renderDeckList();
    };

    window.deleteCurrentDeckSlot = function() {
        const active = TCG.DeckStorage.getActiveDeck();
        if (!confirm(`デッキ「${active.name}」を削除しますか？`)) return;
        const res = TCG.DeckStorage.deleteDeck(active.id);
        if (!res.ok) {
            alert(res.message);
            return;
        }
        renderDeckSelector();
        renderDeckList();
    };

    // カード追加・削除
    function addToDeck(cardName) {
        const res = TCG.DeckStorage.addCardToActive(cardName);
        if (!res.ok) {
            alert(res.message);
            return;
        }
        renderDeckSelector();
        renderDeckList();
    }

    window.removeFromDeck = function(cardName) {
        TCG.DeckStorage.removeCardFromActive(cardName);
        renderDeckSelector();
        renderDeckList();
    };

    window.clearDeck = function() {
        const active = TCG.DeckStorage.getActiveDeck();
        if (confirm(`「${active.name}」のカードをすべて空にしますか？`)) {
            TCG.DeckStorage.clearActiveDeck();
            renderDeckSelector();
            renderDeckList();
        }
    };

    function renderDeckList() {
        const listDisplay = document.getElementById('deck-list-display');
        const countDisplay = document.getElementById('deck-count-display');
        const ruleStatusEl = document.getElementById('deck-rule-status');
        if (!listDisplay || !countDisplay) return;

        const active = TCG.DeckStorage.getActiveDeck();
        const cards = active.cards;
        const maxDeck = TCG.CONFIG.RULES.MAX_DECK_CARDS;
        const simpleDeck = TCG.CONFIG.RULES.SIMPLE_DECK_CARDS;

        listDisplay.innerHTML = '';
        countDisplay.textContent = `${cards.length} / ${maxDeck}`;

        if (cards.length === maxDeck) {
            countDisplay.style.color = '#10b981';
            if (ruleStatusEl) {
                ruleStatusEl.textContent = '✅ 通常ルール（40枚）OK';
                ruleStatusEl.className = 'deck-rule-badge ok';
            }
        } else if (cards.length === simpleDeck) {
            countDisplay.style.color = '#0056b3';
            if (ruleStatusEl) {
                ruleStatusEl.textContent = '🧪 簡易テストルール（20枚）OK';
                ruleStatusEl.className = 'deck-rule-badge simple';
            }
        } else {
            countDisplay.style.color = '#718096';
            if (ruleStatusEl) {
                ruleStatusEl.textContent = '通常40枚 / 簡易テスト20枚（同名3枚まで）';
                ruleStatusEl.className = 'deck-rule-badge';
            }
        }

        if (cards.length === 0) {
            listDisplay.innerHTML = '<li style="text-align:center; padding: 20px; color: #a0aec0;">カードがありません</li>';
            return;
        }

        const deckCounts = {};
        cards.forEach(name => {
            deckCounts[name] = (deckCounts[name] || 0) + 1;
        });

        // コスト昇順 → カード名順で見やすく並べる
        const sortedEntries = Object.entries(deckCounts).sort((a, b) => {
            const cardA = TCG.CardDB.map[a[0]];
            const cardB = TCG.CardDB.map[b[0]];
            const costA = cardA ? cardA.cost : 999;
            const costB = cardB ? cardB.cost : 999;
            if (costA !== costB) return costA - costB;
            return a[0].localeCompare(b[0], 'ja');
        });

        sortedEntries.forEach(([cardName, count]) => {
            const cardData = TCG.CardDB.map[cardName];
            let colorBorder = '#e2e8f0';
            let costTag = '';
            if (cardData) {
                colorBorder = TCG.CONFIG.COLOR_BORDER_HEX[cardData.mainColor] || '#e2e8f0';
                costTag = `<span class="deck-cost-mini">${cardData.cost}</span>`;
            }

            const li = document.createElement('li');
            li.className = 'deck-list-item';
            li.style.borderLeft = `4px solid ${colorBorder}`;
            li.innerHTML = `<span class="deck-item-name">${costTag}${TCG.escapeHtml(cardName)}</span> <span class="card-count-badge">${count}枚</span>`;
            li.onclick = () => window.removeFromDeck(cardName);
            listDisplay.appendChild(li);
        });
    }

    // ==========================================
    // デッキコード入出力モーダル
    // ==========================================
    window.openDeckCodeModal = function(mode) {
        const modal = document.getElementById('deck-code-modal');
        const title = document.getElementById('deck-code-modal-title');
        const desc = document.getElementById('deck-code-modal-desc');
        const area = document.getElementById('deck-code-textarea');
        const actionBtn = document.getElementById('deck-code-action-btn');

        if (mode === 'export') {
            const active = TCG.DeckStorage.getActiveDeck();
            if (active.cards.length === 0) {
                alert('デッキが空のためコードを出力できません。');
                return;
            }
            const code = TCG.DeckStorage.exportDeckCode(active.id);
            title.textContent = `📋 デッキコード書き出し（${active.name}）`;
            desc.textContent = 'この文字列をコピーして共有すると、別の端末やシークレットブラウザでも同じデッキを復元できます。';
            area.value = code;
            area.readOnly = true;
            actionBtn.textContent = '📋 クリップボードにコピー';
            actionBtn.onclick = async () => {
                try {
                    await navigator.clipboard.writeText(code);
                    alert('デッキコードをコピーしました！');
                } catch (e) {
                    area.select();
                    document.execCommand('copy');
                    alert('デッキコードをコピーしました！');
                }
            };
        } else {
            title.textContent = '📥 デッキコードから新規読み込み';
            desc.textContent = '共有されたデッキコード（TCGDECK1:...）を貼り付けて「読み込む」を押すと、新しいデッキスロットとして保存されます。';
            area.value = '';
            area.readOnly = false;
            area.placeholder = 'ここに TCGDECK1:... を貼り付け';
            actionBtn.textContent = '📥 新規デッキとして読み込む';
            actionBtn.onclick = () => {
                const res = TCG.DeckStorage.importDeckCode(area.value);
                if (!res.ok) {
                    alert(res.message);
                    return;
                }
                renderDeckSelector();
                renderDeckList();
                closeDeckCodeModal();
                let msg = `デッキ「${res.deck.name}」（${res.deck.cards.length}枚）を読み込みました！`;
                if (res.unknownCards.length > 0) {
                    msg += `\n※現在のカードDBに未登録のカードが含まれます: ${res.unknownCards.join(', ')}`;
                }
                alert(msg);
            };
        }

        modal.classList.add('open');
    };

    window.closeDeckCodeModal = function() {
        document.getElementById('deck-code-modal')?.classList.remove('open');
    };

    // ==========================================
    // FAQ描画
    // ==========================================
    async function loadFAQView() {
        const container = document.getElementById('faq-container');
        try {
            const faqList = await TCG.CardDB.loadFAQ();
            container.innerHTML = '';
            if (faqList.length === 0) {
                container.innerHTML = '<p style="text-align:center; color:#718096;">まだFAQが登録されていません。</p>';
            } else {
                faqList.forEach(item => {
                    const details = document.createElement('details');
                    const summary = document.createElement('summary');
                    const p = document.createElement('p');
                    summary.textContent = 'Q. ' + item.question;
                    p.textContent = 'A. ' + item.answer;
                    details.appendChild(summary);
                    details.appendChild(p);
                    container.appendChild(details);
                });
            }
            faqLoaded = true;
        } catch (error) {
            console.error('FAQ読み込みエラー:', error);
            container.innerHTML = '<p style="color:red; text-align:center;">データの読み込みに失敗しました。</p>';
        }
    }

    initPortal();
})();
