// ==========================================
// 共通設定・定数（ポータル・対戦画面で共有）
// ==========================================
window.TCG = window.TCG || {};

TCG.CONFIG = {
    VERSION: '6.0',

    // スプレッドシートのTSV公開URL
    FAQ_TSV_URL: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSrrCPPFRXOTL8Ji2ZiTd5Nc9ytNOD2Mdg7zCiH_cZjiFEZsY0vPUeGdEKi1FTjDUwsTPNZ5Q_O-qj_/pub?gid=0&single=true&output=tsv',
    CARDS_TSV_URL: 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSrrCPPFRXOTL8Ji2ZiTd5Nc9ytNOD2Mdg7zCiH_cZjiFEZsY0vPUeGdEKi1FTjDUwsTPNZ5Q_O-qj_/pub?gid=646055905&single=true&output=tsv',

    // お問い合わせGoogleフォームURL
    CONTACT_FORM_URL: 'https://docs.google.com/forms/d/e/1FAIpQLSctrPMxXdnsAHFTtAs3eyMGinEaJzEzkBEBvSdwJ8VKaNbk1w/viewform?usp=sharing&ouid=115070122108366484813',

    // 属性カラー定義
    COLOR_CHARS: ['赤', '青', '緑', '黄', '橙', '紫'],
    COLOR_BORDER_HEX: {
        '赤': '#ff4444',
        '青': '#4444ff',
        '緑': '#44aa44',
        '黄': '#ffcc00',
        '橙': '#ff8800',
        '紫': '#aa44cc'
    },
    COLOR_ATTR_CLASS: {
        '赤': 'attr-red',
        '青': 'attr-blue',
        '緑': 'attr-green',
        '黄': 'attr-yellow',
        '橙': 'attr-orange',
        '紫': 'attr-purple'
    },

    // ゲームルール定数
    RULES: {
        MAX_DECK_CARDS: 40,
        SIMPLE_DECK_CARDS: 20,
        MAX_SAME_CARD: 3,
        MAX_FIELD_SUMMONS: 7,
        MAX_HAND_SIZE: 10,
        NORMAL: { deck: 40, life: 20, hand: 5 },
        SIMPLE: { deck: 20, life: 10, hand: 4 }
    }
};

// HTMLエスケープ共通関数
TCG.escapeHtml = function(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};
