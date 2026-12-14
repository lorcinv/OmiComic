import { t } from '../i18n';
import { MIN_READER_ZOOM, MAX_READER_ZOOM } from '../hooks/useReaderZoom';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { consumeDismissGesture } from '../hooks/consumeDismissGesture';
import MobileIcon from './MobileIcon';
import { DEFAULT_ADJUSTMENTS, type AutoReadOptions, type ImageAdjustments } from '../../electron/shared/readerPreferences';

export interface PagingProps {
  panoramaPageStep: number;
  onPanoramaPageStep: (step: number) => void;
  autoRead: AutoReadOptions;
  onAutoRead: (next: AutoReadOptions) => void;
  onFlushAutoRead: () => void;
}

export interface RotateProps {
  rotation?: number;
  rotationLocked?: boolean;
  rotateDisabled?: boolean;
  onRotation?: (angle: number) => void;
  onResetRotation?: () => void;
  onToggleRotationLock?: () => void;
}

interface Props extends PagingProps, RotateProps {
  disabled: boolean; epub: boolean;
  adjustments: ImageAdjustments; onAdjustments: (value: ImageAdjustments) => void;
  running: boolean; onPlay: () => void; onPanel: (open: boolean) => void;
  mobile?: boolean; hideAdjustments?: boolean; trailing?: ReactNode;
  zoom?: number; onZoom?: (scale:number)=>void; onResetZoom?: ()=>void;
}
function Slider({ label, value, min, max, step = 1, unit = '', disabled = false, onChange, onFlush }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onFlush?: () => void; disabled?: boolean; onChange: (value: number) => void;
}) {
  return <label className="reader-tool-slider"><span>{label}<output>{step === 0.05 ? value.toFixed(2) : value}{unit}</output></span>
    <input aria-label={label} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onPointerUp={onFlush} onKeyUp={onFlush} onBlur={onFlush} onChange={e => onChange(Number(e.target.value))} />
  </label>;
}
export function ReaderPagingIcon() {
  return (
    <svg className="reader-paging-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 10.6c-.9-1.1-2.2-1.6-3.8-1.6H4.6a1.1 1.1 0 0 0-1.1 1.1v7.6a1.1 1.1 0 0 0 1.1 1.1h3.6c1.6 0 2.9.5 3.8 1.4m0-9.6c.9-1.1 2.2-1.6 3.8-1.6h3.6a1.1 1.1 0 0 1 1.1 1.1v7.6a1.1 1.1 0 0 1-1.1 1.1h-3.6c-1.6 0-2.9.5-3.8 1.4v-9.6"/>
      <path d="M7.8 5.9a6.4 6.4 0 0 1 8.3 0"/>
      <path d="m15.3 3.5.9 2.4-2.5.5"/>
    </svg>
  );
}

export function ReaderRotateIcon() {
  return (
    <svg className="reader-rotate-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="7.5" y="10" width="9" height="10" rx="1.5" transform="rotate(-12 12 15)"/>
      <path d="M7.6 5.9a6.6 6.6 0 0 1 8.8 0"/>
      <path d="m15.6 3.5.9 2.4-2.5.5"/>
    </svg>
  );
}

const ROTATION_PRESETS = [-180, -90, 0, 90, 180] as const;

export function ReaderRotateControls({
  rotation = 0,
  rotationLocked = false,
  rotateDisabled = false,
  onRotation,
  onResetRotation,
  onToggleRotationLock,
}: RotateProps) {
  return <>
    <Slider label={t('旋转角度')} min={-180} max={180} step={1} unit="°" disabled={rotateDisabled}
      value={rotation} onChange={value => onRotation?.(value)} />
    <div className="reader-rotate-presets" role="group" aria-label={t('旋转预设')}>
      {ROTATION_PRESETS.map(deg => (
        <button key={deg} type="button" disabled={rotateDisabled} aria-pressed={rotation === deg} onClick={() => onRotation?.(deg)}>
          {deg}°
        </button>
      ))}
    </div>
    <div className="reader-rotate-actions">
      <button type="button" className="reader-tool-reset" disabled={rotateDisabled} onClick={() => onResetRotation?.()}>
        {t('重置旋转')}
      </button>
      <button type="button" className={`reader-tool-reset reader-rotate-lock ${rotationLocked ? 'is-active' : ''}`}
        aria-pressed={rotationLocked} disabled={rotateDisabled} onClick={() => onToggleRotationLock?.()}>
        {t('锁定旋转')}
      </button>
    </div>
  </>;
}

export function ReaderPagingControls({ panoramaPageStep, onPanoramaPageStep, autoRead, onAutoRead, onFlushAutoRead }: PagingProps) {
  return <>
    <Slider label={t('全景翻页页数')} min={0.25} max={2} step={0.25} unit={' ' + t('页')}
      value={panoramaPageStep} onChange={onPanoramaPageStep} />
    <Slider label={t('全景滚动速度')} min={10} max={400} step={10} unit={' ' + t('像素/秒')}
      value={autoRead.scrollPixelsPerSecond} onChange={scrollPixelsPerSecond => onAutoRead({ ...autoRead, scrollPixelsPerSecond })} onFlush={onFlushAutoRead} />
    <Slider label={t('自动翻页间隔')} min={1} max={60} unit={' ' + t('秒')}
      value={autoRead.intervalSeconds} onChange={intervalSeconds => onAutoRead({ ...autoRead, intervalSeconds })} onFlush={onFlushAutoRead} />
  </>;
}

export default function ReaderTools(props: Props) {
  const [panel, setPanel] = useState<'adjustments' | 'paging' | 'rotate' | 'zoom' | null>(null);
  const [position, setPosition] = useState({ left: 8, top: 52 });
  const tools = useRef<HTMLDivElement>(null), popup = useRef<HTMLDivElement>(null);
  const adjustmentsButton = useRef<HTMLButtonElement>(null);
  const pagingButton = useRef<HTMLButtonElement>(null);
  const rotateButton = useRef<HTMLButtonElement>(null);
  const zoomButton = useRef<HTMLButtonElement>(null);
  const trigger = panel === 'zoom' ? zoomButton : panel === 'paging' ? pagingButton : panel === 'rotate' ? rotateButton : adjustmentsButton;
  const title = t(panel === 'zoom' ? '缩放' : panel === 'paging' ? '翻页设置' : panel === 'rotate' ? '旋转' : '画面调整');
  const onPanel = useRef(props.onPanel); onPanel.current = props.onPanel;
  useLayoutEffect(() => { onPanel.current(Boolean(panel)); return () => onPanel.current(false); }, [panel]);
  useEffect(() => { if (panel === 'rotate' && props.rotateDisabled) setPanel(null); }, [panel, props.rotateDisabled]);
  useLayoutEffect(() => {
    if (!panel) return;
    const reposition = () => {
      const box = trigger.current?.getBoundingClientRect();
      if (box) setPosition({ left: Math.max(8, Math.min(box.left, window.innerWidth - Math.min(356, window.innerWidth - 16) - 8)), top: Math.min(box.bottom + 12, window.innerHeight - 100) });
    };
    reposition(); window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
  }, [panel]);
  useEffect(() => {
    if (!panel) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || tools.current?.contains(target) || pagingButton.current?.contains(target) || rotateButton.current?.contains(target) || popup.current?.contains(target)) return;
      // GlassSelect renders its own listbox in a portal.
      if (target instanceof Element && target.closest('[role="listbox"]')) return;
      consumeDismissGesture(event);
      setPanel(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[role="listbox"]')) return;
      event.preventDefault(); event.stopImmediatePropagation(); setPanel(null);
      trigger.current?.focus({ preventScroll: true });
    };
    const back = () => setPanel(null);
    document.addEventListener('pointerdown', outside, true); window.addEventListener('keydown', key, true);
    window.addEventListener('omi-reader-close-panel', back);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', key, true); window.removeEventListener('omi-reader-close-panel', back); };
  }, [panel]);
  return <><div className="reader-extra-tools" ref={tools}>
    {!props.hideAdjustments && <button ref={adjustmentsButton} className={panel === 'adjustments' ? 'is-active' : ''} disabled={props.disabled} aria-expanded={panel === 'adjustments'} aria-haspopup="dialog" aria-label={t("画面调整")} title={t("画面调整")} onClick={() => setPanel(panel === 'adjustments' ? null : 'adjustments')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v16M12 4v16M19 4v16M2 9h6M9 15h6M16 7h6" /></svg><span>{t("画面调整")}</span>
    </button>}
    {props.trailing}
    {!props.mobile && <button ref={zoomButton} disabled={props.disabled} className={`reader-zoom-toggle${panel==='zoom'?' is-active':''}`} aria-label={t('缩放')} aria-expanded={panel==='zoom'} aria-haspopup="dialog" onClick={()=>setPanel(panel==='zoom'?null:'zoom')}>{t('缩放')} {Math.round((props.zoom??1)*100)}%</button>}
    {!props.mobile && <button data-reader-auto-play className={props.running ? 'is-active' : ''} disabled={props.disabled} onClick={() => { setPanel(null); props.onPlay(); }} aria-pressed={props.running} aria-label={props.running ? t("暂停自动阅读") : t("开始自动阅读")} title={props.running ? t("暂停自动阅读") : t("开始自动阅读")}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="reader-play-icon">{props.running ? <path d="M7 5h3v14H7zM14 5h3v14h-3z"/> : <path d="m8 5 11 7-11 7Z"/>}</svg>
    </button>}
  </div>
    {props.mobile && <>
      <button type="button" ref={pagingButton} disabled={props.disabled} className={`reader-paging-toggle${panel === 'paging' ? ' is-active' : ''}`}
        aria-expanded={panel === 'paging'} aria-haspopup="dialog" onClick={() => setPanel(panel === 'paging' ? null : 'paging')}>
        <ReaderPagingIcon />
        <span>{t("翻页设置")}</span>
      </button>
      <button type="button" ref={rotateButton} disabled={props.disabled || props.rotateDisabled} className={`reader-paging-toggle reader-rotate-toggle${panel === 'rotate' ? ' is-active' : ''}`}
        aria-expanded={panel === 'rotate'} aria-haspopup="dialog" onClick={() => setPanel(panel === 'rotate' ? null : 'rotate')}>
        <ReaderRotateIcon />
        <span>{t("旋转")}</span>
      </button>
    </>}
    {panel && createPortal(<div className={`reader-tool-panel ${props.mobile?'is-mobile-tool-panel':''} ${panel==='zoom'?'reader-zoom-panel':panel==='rotate'?'reader-rotate-panel':''}`} ref={popup} role="dialog" aria-modal="false" aria-label={title} style={{ left: position.left, top: position.top, maxHeight: `calc(100dvh - ${position.top + 12}px)` }} onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); }}>
      {panel==='zoom'?<>
        <label className="reader-tool-slider"><span>{t('缩放比例')}<output>{Math.round((props.zoom??1)*100)}%</output></span><input aria-label={t('缩放比例')} aria-valuetext={`${Math.round((props.zoom??1)*100)}%`} type="range" min="-100" max="100" step="1" value={Math.round(Math.log(props.zoom??1)/Math.log((props.zoom??1)<1?1/MIN_READER_ZOOM:MAX_READER_ZOOM)*100)} onChange={event=>{const value=Number(event.target.value);props.onZoom?.(Math.pow(value<0?1/MIN_READER_ZOOM:MAX_READER_ZOOM,value/100));}}/></label>
        <div className="reader-zoom-ticks"><span>{MIN_READER_ZOOM*100}%</span><span>100%</span><span>{MAX_READER_ZOOM*100}%</span></div>
        <button className="reader-tool-reset" onClick={()=>props.onResetZoom?.()}>{t('重置大小')}</button>
      </>:<>
      {props.mobile && <div className="reader-tool-heading"><strong>{title}</strong><button aria-label={t("关闭面板")} onClick={() => setPanel(null)}><MobileIcon name="close"/></button></div>}
        {panel === 'paging'
          ? <div className="reader-tool-section"><ReaderPagingControls {...props}/></div>
          : panel === 'rotate'
            ? <div className="reader-tool-section reader-rotate-section"><ReaderRotateControls {...props}/></div>
            : <ReaderAdjustmentControls {...props}/>}
      </>}
    </div>, document.body)}
  </>;
}

export function ReaderAdjustmentControls(props: Pick<Props,'adjustments'|'onAdjustments'|'epub'>) {
  const adjust = <K extends keyof ImageAdjustments>(key: K, value: ImageAdjustments[K]) => props.onAdjustments({ ...props.adjustments, enabled: true, [key]: value });
  return <>
        <div className="reader-tool-section reader-tool-adjustments-lead">
          <strong className="reader-tool-group-title">{t("全局画面调整")}</strong>
          <strong className="reader-tool-subtitle">{t("基础调整")}</strong>
          <Slider label={t("亮度")} value={props.adjustments.brightness} min={50} max={150} unit="%" onChange={v => adjust('brightness', v)} />
          <Slider label={t("对比度")} value={props.adjustments.contrast} min={50} max={150} unit="%" onChange={v => adjust('contrast', v)} />
          <Slider label={t("伽马")} value={props.adjustments.gamma} min={.5} max={2} step={.05} onChange={v => adjust('gamma', v)} />
        </div>
        <div className="reader-tool-section"><strong className="reader-tool-subtitle">{t("滤镜")}</strong>
          <Slider label={t("暖色")} value={props.adjustments.warmth} min={0} max={100} unit="%" onChange={v => adjust('warmth', v)} />
          <label className="reader-tool-switch"><span>{t("灰度")}</span><input type="checkbox" checked={props.adjustments.grayscale} onChange={e => adjust('grayscale', e.target.checked)} /></label>
          <label className="reader-tool-switch"><span>{t("反色")}</span><input type="checkbox" checked={props.adjustments.invert} onChange={e => adjust('invert', e.target.checked)} /></label>
        </div>
        <div className="reader-tool-section"><strong className="reader-tool-subtitle">{t("图像处理")}</strong>
          <Slider label={t("锐化")} value={props.adjustments.sharpen} min={0} max={100} unit="%" disabled={props.epub} onChange={v => adjust('sharpen', v)} />
          <Slider label={t("降噪")} value={props.adjustments.denoise} min={0} max={100} unit="%" disabled={props.epub} onChange={v => adjust('denoise', v)} />
          {props.epub && <p>{t("EPUB 支持基础调整与滤镜。")}</p>}
        </div>
        <button className="reader-tool-reset" onClick={() => props.onAdjustments({ ...DEFAULT_ADJUSTMENTS })}>{t("恢复默认")}</button>
  </>;
}
