import { describe, it, expect } from 'vitest';
import { translateLogMessage } from '../../src/i18n/logTranslator';

describe('logTranslator: vision unsupported retry messages', () => {
  const zhEn = [
    ['請求 #2：模型「nvidia/nemotron-3-ultra-550b-a55b」[圖片輸入不支援 (HTTP 200 假成功)] 上游未啟用多模態處理（Received multimodal data but multimodal processing is not enabled. Use --enable-multimodal flag），已記錄此模型不支援圖片，將自動略過圖片並保留文字重送。',
     'Image input unsupported (HTTP 200 fake success)'],
    ['請求 #2：模型「nvidia/nemotron-3-ultra-550b-a55b」不支援圖片輸入（已記錄能力），立即略過圖片並重試同一模型。',
     'does not support image input (capability recorded)'],
    ['請求 #2：模型「x」第 1 輪因不支援圖片輸入觸發剝圖重試，立即重試同一模型。',
     'triggered image-stripping retry'],
    ['請求 #2：模型「x」因不支援圖片輸入已自動剝圖，立即重試（不等待）。',
     'retrying immediately (no wait)']
  ];

  for (const [zh, expectEn] of zhEn) {
    it(`translates to en: ${expectEn}`, () => {
      const r = translateLogMessage(zh, 'en');
      expect(r).toContain(expectEn);
      expect(r).not.toBe(zh);
    });
  }

  it('translates the learning message to ja', () => {
    const ja = translateLogMessage('請求 #2：模型「x」不支援圖片輸入（已記錄能力），立即略過圖片並重試同一模型。', 'ja');
    expect(ja).toContain('画像入力に対応していません');
  });

  it('leaves zh-TW untouched', () => {
    const zh = '請求 #2：模型「x」不支援圖片輸入（已記錄能力），立即略過圖片並重試同一模型。';
    expect(translateLogMessage(zh, 'zh-TW')).toBe(zh);
  });
});
