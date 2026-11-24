"use client";

import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

const pdfOptions = { isEvalSupported: false, enableXfa: false };

export default function PdfPreview({
  url, page, zoom, onPageCount, onError,
}: {
  url: string;
  page: number;
  zoom: number;
  onPageCount: (count: number) => void;
  onError: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="pdf-fit" ref={frame}>
      <Document loading={<div className="skeleton pdf-skeleton" role="status" aria-label="Loading PDF" />}
        file={url} options={pdfOptions} onLoadError={onError} onSourceError={onError}
        onLoadSuccess={({ numPages }) => onPageCount(numPages)}>
        {width > 0 && <Page pageNumber={page} width={width} scale={zoom}
          renderAnnotationLayer={false} onRenderError={onError} onLoadError={onError} />}
      </Document>
    </div>
  );
}
