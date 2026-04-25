import React, { useState, useEffect, useRef, useCallback } from 'react';
import io from 'socket.io-client';

const CANVAS_WIDTH = 1920;
const CANVAS_HEIGHT = 1080;

const TOOLS = {
  PEN: 'pen',
  LINE: 'line',
  RECTANGLE: 'rectangle',
  CIRCLE: 'circle',
  ERASER: 'eraser'
};

const PRESET_COLORS = [
  '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff',
  '#ffff00', '#ff00ff', '#00ffff', '#ff8800', '#8800ff'
];

function App() {
  const [socket, setSocket] = useState(null);
  const [roomId, setRoomId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [userCount, setUserCount] = useState(1);

  const [currentTool, setCurrentTool] = useState(TOOLS.PEN);
  const [currentColor, setCurrentColor] = useState('#000000');
  const [lineWidth, setLineWidth] = useState(3);
  const [isFilled, setIsFilled] = useState(false);

  const [isDrawing, setIsDrawing] = useState(false);
  const [startPoint, setStartPoint] = useState({ x: 0, y: 0 });
  const [currentPath, setCurrentPath] = useState([]);

  const [drawingHistory, setDrawingHistory] = useState([]);
  const [undoneActions, setUndoneActions] = useState([]);

  const mainCanvasRef = useRef(null);
  const previewCanvasRef = useRef(null);
  const mainCtxRef = useRef(null);
  const previewCtxRef = useRef(null);
  const canvasWrapperRef = useRef(null);
  const copyTimeoutRef = useRef(null);
  const lastValidCoordsRef = useRef({ x: 0, y: 0 });

  const initCanvas = useCallback(() => {
    const mainCanvas = mainCanvasRef.current;
    const previewCanvas = previewCanvasRef.current;
    
    if (!mainCanvas || !previewCanvas) return;

    mainCanvas.width = CANVAS_WIDTH;
    mainCanvas.height = CANVAS_HEIGHT;
    previewCanvas.width = CANVAS_WIDTH;
    previewCanvas.height = CANVAS_HEIGHT;

    mainCtxRef.current = mainCanvas.getContext('2d');
    previewCtxRef.current = previewCanvas.getContext('2d');

    const mainCtx = mainCtxRef.current;
    const previewCtx = previewCtxRef.current;

    mainCtx.fillStyle = '#ffffff';
    mainCtx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    
    mainCtx.lineCap = 'round';
    mainCtx.lineJoin = 'round';
    previewCtx.lineCap = 'round';
    previewCtx.lineJoin = 'round';
  }, []);

  const drawPath = useCallback((ctx, points, color, width) => {
    if (points.length < 2) return;

    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);

    for (let i = 1; i < points.length - 1; i++) {
      const xc = (points[i].x + points[i + 1].x) / 2;
      const yc = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
    }

    if (points.length >= 2) {
      const last = points[points.length - 1];
      const secondLast = points[points.length - 2];
      ctx.lineTo(last.x, last.y);
    }

    ctx.stroke();
  }, []);

  const drawLine = useCallback((ctx, start, end, color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
  }, []);

  const drawRectangle = useCallback((ctx, start, end, color, width, filled) => {
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x);
    const h = Math.abs(end.y - start.y);

    if (filled) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeRect(x, y, w, h);
    }
  }, []);

  const drawCircle = useCallback((ctx, start, end, color, width, filled) => {
    const radiusX = Math.abs(end.x - start.x) / 2;
    const radiusY = Math.abs(end.y - start.y) / 2;
    const centerX = Math.min(start.x, end.x) + radiusX;
    const centerY = Math.min(start.y, end.y) + radiusY;

    ctx.beginPath();
    ctx.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, Math.PI * 2);

    if (filled) {
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }, []);

  const drawEraser = useCallback((ctx, points, width) => {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0, 0, 0, 1)';

    points.forEach(point => {
      ctx.beginPath();
      ctx.arc(point.x, point.y, width / 2, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.globalCompositeOperation = 'source-over';
  }, []);

  const clearPreviewCanvas = useCallback(() => {
    const previewCtx = previewCtxRef.current;
    if (!previewCtx) return;
    previewCtx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  }, []);

  const redrawCanvas = useCallback((actions) => {
    const mainCtx = mainCtxRef.current;
    if (!mainCtx) return;

    mainCtx.fillStyle = '#ffffff';
    mainCtx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    actions.forEach(action => {
      if (!action) return;
      
      switch (action.type) {
        case TOOLS.PEN:
          drawPath(mainCtx, action.points, action.color, action.lineWidth);
          break;
        case TOOLS.LINE:
          drawLine(mainCtx, action.start, action.end, action.color, action.lineWidth);
          break;
        case TOOLS.RECTANGLE:
          drawRectangle(mainCtx, action.start, action.end, action.color, action.lineWidth, action.filled);
          break;
        case TOOLS.CIRCLE:
          drawCircle(mainCtx, action.start, action.end, action.color, action.lineWidth, action.filled);
          break;
        case TOOLS.ERASER:
          drawEraser(mainCtx, action.points, action.lineWidth);
          break;
        default:
          break;
      }
    });
  }, [drawPath, drawLine, drawRectangle, drawCircle, drawEraser]);

  const getCanvasCoordinates = useCallback((e) => {
    const mainCanvas = mainCanvasRef.current;
    if (!mainCanvas) return { x: 0, y: 0 };

    const rect = mainCanvas.getBoundingClientRect();
    const scaleX = mainCanvas.width / rect.width;
    const scaleY = mainCanvas.height / rect.height;

    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  }, []);

  const handleMouseDown = useCallback((e) => {
    const coords = getCanvasCoordinates(e);
    setIsDrawing(true);
    setStartPoint(coords);

    if (currentTool === TOOLS.PEN || currentTool === TOOLS.ERASER) {
      setCurrentPath([coords]);
    }
  }, [currentTool, getCanvasCoordinates]);

  const handleMouseMove = useCallback((e) => {
    const coords = getCanvasCoordinates(e);
    lastValidCoordsRef.current = coords;

    if (!isDrawing) return;

    const previewCtx = previewCtxRef.current;
    if (!previewCtx) return;

    clearPreviewCanvas();

    switch (currentTool) {
      case TOOLS.PEN:
        setCurrentPath(prev => {
          const newPath = [...prev, coords];
          drawPath(previewCtx, newPath, currentColor, lineWidth);
          return newPath;
        });
        break;
      case TOOLS.LINE:
        drawLine(previewCtx, startPoint, coords, currentColor, lineWidth);
        break;
      case TOOLS.RECTANGLE:
        drawRectangle(previewCtx, startPoint, coords, currentColor, lineWidth, isFilled);
        break;
      case TOOLS.CIRCLE:
        drawCircle(previewCtx, startPoint, coords, currentColor, lineWidth, isFilled);
        break;
      case TOOLS.ERASER:
        setCurrentPath(prev => {
          const newPath = [...prev, coords];
          drawEraser(previewCtx, newPath, lineWidth);
          return newPath;
        });
        break;
      default:
        break;
    }
  }, [isDrawing, currentTool, startPoint, currentColor, lineWidth, isFilled, 
      getCanvasCoordinates, clearPreviewCanvas, drawPath, drawLine, drawRectangle, 
      drawCircle, drawEraser]);

  const handleMouseUp = useCallback((e, overrideCoords = null) => {
    if (!isDrawing) return;

    const coords = overrideCoords || getCanvasCoordinates(e);
    const mainCtx = mainCtxRef.current;
    if (!mainCtx) return;

    let action = null;

    switch (currentTool) {
      case TOOLS.PEN:
        if (currentPath.length > 1) {
          action = {
            type: TOOLS.PEN,
            points: [...currentPath],
            color: currentColor,
            lineWidth: lineWidth
          };
        }
        break;
      case TOOLS.LINE:
        action = {
          type: TOOLS.LINE,
          start: startPoint,
          end: coords,
          color: currentColor,
          lineWidth: lineWidth
        };
        break;
      case TOOLS.RECTANGLE:
        action = {
          type: TOOLS.RECTANGLE,
          start: startPoint,
          end: coords,
          color: currentColor,
          lineWidth: lineWidth,
          filled: isFilled
        };
        break;
      case TOOLS.CIRCLE:
        action = {
          type: TOOLS.CIRCLE,
          start: startPoint,
          end: coords,
          color: currentColor,
          lineWidth: lineWidth,
          filled: isFilled
        };
        break;
      case TOOLS.ERASER:
        if (currentPath.length > 0) {
          action = {
            type: TOOLS.ERASER,
            points: [...currentPath],
            lineWidth: lineWidth
          };
        }
        break;
      default:
        break;
    }

    if (action) {
      setDrawingHistory(prev => [...prev, action]);
      setUndoneActions([]);
      redrawCanvas([...drawingHistory, action]);

      if (socket) {
        socket.emit('draw-action', {
          roomId,
          action: { ...action, isTemporary: false }
        });
      }
    }

    clearPreviewCanvas();
    setIsDrawing(false);
    setCurrentPath([]);
  }, [isDrawing, currentTool, currentPath, startPoint, currentColor, lineWidth, 
      isFilled, drawingHistory, socket, roomId, getCanvasCoordinates, 
      clearPreviewCanvas, redrawCanvas]);

  const handleMouseLeave = useCallback(() => {
    if (isDrawing) {
      handleMouseUp(null, lastValidCoordsRef.current);
    }
  }, [isDrawing, handleMouseUp]);

  const handleUndo = useCallback(() => {
    if (drawingHistory.length === 0) return;

    const lastAction = drawingHistory[drawingHistory.length - 1];
    const newHistory = drawingHistory.slice(0, -1);

    setDrawingHistory(newHistory);
    setUndoneActions(prev => [...prev, lastAction]);
    redrawCanvas(newHistory);

    if (socket) {
      socket.emit('undo-action', {
        roomId,
        actionIndex: newHistory.length
      });
    }
  }, [drawingHistory, socket, roomId, redrawCanvas]);

  const handleRedo = useCallback(() => {
    if (undoneActions.length === 0) return;

    const actionToRestore = undoneActions[undoneActions.length - 1];
    const newHistory = [...drawingHistory, actionToRestore];

    setDrawingHistory(newHistory);
    setUndoneActions(prev => prev.slice(0, -1));
    redrawCanvas(newHistory);

    if (socket) {
      socket.emit('redo-action', {
        roomId,
        actionIndex: newHistory.length - 1
      });
    }
  }, [undoneActions, drawingHistory, socket, roomId, redrawCanvas]);

  const handleClearCanvas = useCallback(() => {
    setDrawingHistory([]);
    setUndoneActions([]);
    redrawCanvas([]);

    if (socket) {
      socket.emit('clear-canvas', roomId);
    }
  }, [socket, roomId, redrawCanvas]);

  const handleExport = useCallback(() => {
    const mainCanvas = mainCanvasRef.current;
    if (!mainCanvas) return;

    const link = document.createElement('a');
    link.download = `whiteboard-${roomId}-${Date.now()}.png`;
    link.href = mainCanvas.toDataURL('image/png');
    link.click();
  }, [roomId]);

  const handleCopyRoomId = useCallback(() => {
    const url = `${window.location.origin}?room=${roomId}`;
    navigator.clipboard.writeText(url).then(() => {
      const btn = document.querySelector('.copy-btn');
      if (btn) {
        const originalText = btn.textContent;
        btn.textContent = '已复制!';
        if (copyTimeoutRef.current) {
          clearTimeout(copyTimeoutRef.current);
        }
        copyTimeoutRef.current = setTimeout(() => {
          btn.textContent = originalText;
        }, 2000);
      }
    });
  }, [roomId]);

  const initSocketConnection = useCallback((existingRoomId) => {
    const newSocket = io('http://localhost:3001', {
      transports: ['websocket', 'polling']
    });

    newSocket.on('connect', () => {
      console.log('Connected to server');
      
      if (existingRoomId) {
        newSocket.emit('join-room', existingRoomId);
      } else {
        newSocket.emit('create-room');
      }
    });

    newSocket.on('room-created', (createdRoomId) => {
      console.log('Room created:', createdRoomId);
      setRoomId(createdRoomId);
      setIsLoading(false);
      const url = new URL(window.location);
      url.searchParams.set('room', createdRoomId);
      window.history.replaceState({}, '', url.toString());
    });

    newSocket.on('room-joined', (data) => {
      console.log('Room joined:', data.roomId);
      setRoomId(data.roomId);
      setIsLoading(false);
      
      if (data.history && data.history.length > 0) {
        setDrawingHistory(data.history);
        redrawCanvas(data.history);
      }
    });

    newSocket.on('room-not-found', (roomId) => {
      setError(`房间 ${roomId} 不存在，将创建新房间`);
      setIsLoading(false);
      newSocket.emit('create-room');
    });

    newSocket.on('remote-draw-action', (data) => {
      console.log('Received remote action:', data);
      const { action } = data;
      if (action && !action.isTemporary) {
        setDrawingHistory(prev => {
          const newHistory = [...prev, action];
          redrawCanvas(newHistory);
          return newHistory;
        });
      }
    });

    newSocket.on('remote-undo', (data) => {
      console.log('Received remote undo:', data);
      setDrawingHistory(prev => {
        const newHistory = prev.slice(0, data.actionIndex);
        redrawCanvas(newHistory);
        return newHistory;
      });
    });

    newSocket.on('remote-redo', (data) => {
      console.log('Received remote redo:', data);
    });

    newSocket.on('remote-clear-canvas', () => {
      console.log('Received remote clear canvas');
      setDrawingHistory([]);
      setUndoneActions([]);
      redrawCanvas([]);
    });

    newSocket.on('user-joined', (data) => {
      console.log('User joined:', data);
      setUserCount(data.userCount);
    });

    newSocket.on('user-left', (data) => {
      console.log('User left:', data);
      setUserCount(data.userCount);
    });

    newSocket.on('disconnect', () => {
      console.log('Disconnected from server');
    });

    newSocket.on('connect_error', (err) => {
      console.error('Connection error:', err);
      setError('连接服务器失败，请确保后端服务已启动');
      setIsLoading(false);
    });

    setSocket(newSocket);
  }, [redrawCanvas]);

  useEffect(() => {
    initCanvas();

    const urlParams = new URLSearchParams(window.location.search);
    const existingRoomId = urlParams.get('room');

    initSocketConnection(existingRoomId);

    return () => {
      if (socket) {
        socket.disconnect();
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'z') {
          e.preventDefault();
          if (e.shiftKey) {
            handleRedo();
          } else {
            handleUndo();
          }
        } else if (e.key === 'y') {
          e.preventDefault();
          handleRedo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  if (isLoading) {
    return (
      <div className="loading">
        <div>正在连接服务器...</div>
      </div>
    );
  }

  return (
    <div className="app-container">
      <header className="header">
        <h1>🎨 实时协作白板</h1>
        <div className="room-info">
          <div className="room-id-display">
            房间 ID: {roomId}
          </div>
          <button className="copy-btn" onClick={handleCopyRoomId}>
            复制分享链接
          </button>
          <div className="user-count">
            👥 在线: {userCount}
          </div>
        </div>
      </header>

      <div className="toolbar">
        <div className="tool-group">
          <button
            className={`tool-btn ${currentTool === TOOLS.PEN ? 'active' : ''}`}
            onClick={() => setCurrentTool(TOOLS.PEN)}
          >
            ✏️ 画笔
          </button>
          <button
            className={`tool-btn ${currentTool === TOOLS.LINE ? 'active' : ''}`}
            onClick={() => setCurrentTool(TOOLS.LINE)}
          >
            📏 直线
          </button>
          <button
            className={`tool-btn ${currentTool === TOOLS.RECTANGLE ? 'active' : ''}`}
            onClick={() => setCurrentTool(TOOLS.RECTANGLE)}
          >
            ⬜ 矩形
          </button>
          <button
            className={`tool-btn ${currentTool === TOOLS.CIRCLE ? 'active' : ''}`}
            onClick={() => setCurrentTool(TOOLS.CIRCLE)}
          >
            ⭕ 圆形
          </button>
          <button
            className={`tool-btn ${currentTool === TOOLS.ERASER ? 'active' : ''}`}
            onClick={() => setCurrentTool(TOOLS.ERASER)}
          >
            🧹 橡皮擦
          </button>
        </div>

        <div className="size-control">
          <label>粗细:</label>
          <input
            type="range"
            min="1"
            max="20"
            value={lineWidth}
            onChange={(e) => setLineWidth(parseInt(e.target.value))}
          />
          <span>{lineWidth}px</span>
        </div>

        <div className="color-control">
          <label>颜色:</label>
          <input
            type="color"
            className="color-picker"
            value={currentColor}
            onChange={(e) => setCurrentColor(e.target.value)}
          />
          <div className="preset-colors">
            {PRESET_COLORS.map((color) => (
              <div
                key={color}
                className={`color-swatch ${currentColor === color ? 'active' : ''}`}
                style={{ backgroundColor: color }}
                onClick={() => setCurrentColor(color)}
              />
            ))}
          </div>
        </div>

        {(currentTool === TOOLS.RECTANGLE || currentTool === TOOLS.CIRCLE) && (
          <div className="fill-control">
            <label>
              <input
                type="checkbox"
                checked={isFilled}
                onChange={(e) => setIsFilled(e.target.checked)}
              />
              填充
            </label>
          </div>
        )}

        <div className="tool-group">
          <button
            className="action-btn"
            onClick={handleUndo}
            disabled={drawingHistory.length === 0}
          >
            ↩️ 撤销
          </button>
          <button
            className="action-btn"
            onClick={handleRedo}
            disabled={undoneActions.length === 0}
          >
            ↪️ 重做
          </button>
          <button
            className="action-btn export-btn"
            onClick={handleExport}
          >
            💾 导出PNG
          </button>
          <button
            className="action-btn clear-btn"
            onClick={handleClearCanvas}
          >
            🗑️ 清空
          </button>
        </div>
      </div>

      <div className="canvas-container">
        <div className="canvas-wrapper" ref={canvasWrapperRef}>
          <canvas
            id="main-canvas"
            ref={mainCanvasRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseLeave}
          />
          <canvas
            id="preview-canvas"
            ref={previewCanvasRef}
          />
        </div>
      </div>

      {error && (
        <div style={{
          position: 'fixed',
          bottom: '20px',
          left: '50%',
          transform: 'translateX(-50%)',
          backgroundColor: '#ff4d4f',
          color: 'white',
          padding: '10px 20px',
          borderRadius: '4px',
          zIndex: 1000
        }}>
          {error}
        </div>
      )}
    </div>
  );
}

export default App;
