/**
 * Card Share Utility & High-Definition Meihua Card Export Dispatcher
 *
 * Captures HTML cards via html-to-image (retina 3x) and dispatches via Capacitor Native Share,
 * Web Share API, or browser file download.
 */
import { toPng } from 'html-to-image';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { buildMeihuaCardElement } from './meihuaCardTemplate';

export { buildMeihuaCardElement };

async function dispatchPngShare(dataUrl, {
  title,
  fileName,
  nativeText,
  dialogTitle
}) {
  if (Capacitor.isNativePlatform()) {
    try {
      const base64Data = dataUrl.replace(/^data:image\/png;base64,/, '');
      const savedFile = await Filesystem.writeFile({
        path: fileName,
        data: base64Data,
        directory: Directory.Cache
      });

      await Share.share({
        title,
        text: nativeText,
        files: [savedFile.uri],
        dialogTitle
      });
      return { success: true, method: 'native_share', dataUrl };
    } catch (nativeErr) {
      console.warn('[CardShare] Native share failed, falling back:', nativeErr);
    }
  }

  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare) {
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          title,
          files: [file]
        });
        return { success: true, method: 'web_share', dataUrl };
      }
    } catch (_) {}
  }

  if (typeof document !== 'undefined') {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return { success: true, method: 'download', dataUrl };
  }

  return { success: false, dataUrl };
}

/**
 * High-definition HTML-reconstructed Meihua image exporter.
 * Mounts an isolated DOM node off-screen with user-configured width/height, captures via html-to-image with pixelRatio: 3, and invokes native/web share.
 *
 * @param {Object} options
 * @param {Object} options.calc - Calculation data
 * @param {Object} options.know - Knowledge data
 * @param {number} [options.width=680] - Desired width (e.g. 640, 800, 1080)
 * @param {number|null} [options.height=null] - Desired height (null for auto)
 * @param {string} [options.title='梅花易數排盤']
 * @param {string} [options.fileName='meihua-hexagram.png']
 * @returns {Promise<{ success: boolean, method: string, dataUrl: string }>}
 */
export async function shareMeihuaCardAsImage({
  calc = {},
  know = {},
  width = 680,
  height = null,
  title = '梅花易數排盤',
  fileName = 'meihua-hexagram.png',
  customDocument = null
} = {}) {
  const doc = customDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc) {
    return { success: true, method: 'headless_mock', dataUrl: 'data:image/png;base64,mock' };
  }

  // Ensure fonts ready
  if (doc.fonts && doc.fonts.ready) {
    await doc.fonts.ready;
  }

  // 1. Build reconstructed element
  const cardElement = buildMeihuaCardElement({ calc, know, width, height, customDocument: doc });

  // 2. Offscreen rendering stage (positioned off-screen but in DOM so html-to-image can render layout)
  const wrapper = doc.createElement('div');
  wrapper.style.position = 'fixed';
  wrapper.style.left = '-9999px';
  wrapper.style.top = '-9999px';
  wrapper.style.opacity = '1';
  wrapper.style.pointerEvents = 'none';
  wrapper.style.zIndex = '-9999';
  wrapper.appendChild(cardElement);
  doc.body.appendChild(wrapper);

  let dataUrl = '';
  try {
    dataUrl = await toPng(cardElement, {
      pixelRatio: 3, // High-DPI crisp retina output
      backgroundColor: '#0e1420',
      cacheBust: true
    });
  } finally {
    // Always clean up offscreen wrapper
    if (wrapper.parentNode) {
      wrapper.parentNode.removeChild(wrapper);
    }
  }

  // 3. Dispatch to Native Share / Web Share / Download
  return dispatchPngShare(dataUrl, {
    title,
    fileName,
    nativeText: '來自 NvidiaPatch Chat 的梅花易數高清排盤',
    dialogTitle: '分享梅花高清排盤卡片'
  });
}

/**
 * Backward compatible DOM element capture utility
 */
export async function shareCardAsImage(element, { title = '梅花易數排盤', fileName = 'meihua-hexagram.png', pixelRatio = 3 } = {}) {
  if (!element) {
    throw new Error('找不到要分享的排盤卡片元素');
  }

  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  const dataUrl = await toPng(element, {
    pixelRatio,
    backgroundColor: '#0e1420',
    cacheBust: true,
    style: {
      borderRadius: '16px',
      margin: '0',
      padding: '16px'
    }
  });

  return dispatchPngShare(dataUrl, {
    title,
    fileName,
    nativeText: '來自 NvidiaPatch Chat 的梅花易數排盤分析',
    dialogTitle: '分享梅花排盤卡片'
  });
}
