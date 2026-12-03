import { useRef, type HTMLAttributes } from 'react';
import useMobileLayout from '../hooks/useMobileLayout';
import { useMobileScrim } from '../hooks/mobileScrim';

export default function ModalOverlay({ onClick, onMouseDownCapture, onMouseUpCapture, ...props }: HTMLAttributes<HTMLDivElement>) {
  const mobile = useMobileLayout();
  const backdropPressed = useRef(false);
  useMobileScrim(mobile);

  return <div
    {...props}
    data-shared-scrim={mobile || undefined}
    onMouseDownCapture={event => {
      if (event.button === 0) backdropPressed.current = event.target === event.currentTarget;
      onMouseDownCapture?.(event);
    }}
    onMouseUpCapture={event => {
      if (event.button === 0 && event.target !== event.currentTarget) backdropPressed.current = false;
      onMouseUpCapture?.(event);
    }}
    onClick={onClick && (event => {
      const nativeEvent = event.nativeEvent;
      const mouseClick = 'pointerType' in nativeEvent ? nativeEvent.pointerType === 'mouse' : !mobile;
      // The browser can target the backdrop when a drag starts inside the panel and ends outside it.
      if (mouseClick && event.detail > 0 && event.target === event.currentTarget && !backdropPressed.current) {
        event.stopPropagation();
        return;
      }
      backdropPressed.current = false;
      onClick(event);
    })}
  />;
}
