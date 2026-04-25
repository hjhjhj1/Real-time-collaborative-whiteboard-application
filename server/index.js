const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const rooms = new Map();

io.on('connection', (socket) => {
  console.log('A user connected:', socket.id);

  socket.on('create-room', () => {
    const roomId = uuidv4().substring(0, 8);
    rooms.set(roomId, {
      users: new Set(),
      drawingHistory: []
    });
    console.log('Room created:', roomId);
    socket.emit('room-created', roomId);
  });

  socket.on('join-room', (roomId) => {
    const room = rooms.get(roomId);
    
    if (!room) {
      socket.emit('room-not-found', roomId);
      return;
    }

    socket.join(roomId);
    room.users.add(socket.id);
    
    console.log(`User ${socket.id} joined room ${roomId}`);
    socket.emit('room-joined', { roomId, history: room.drawingHistory });
    
    socket.to(roomId).emit('user-joined', {
      userId: socket.id,
      userCount: room.users.size
    });
  });

  socket.on('leave-room', (roomId) => {
    const room = rooms.get(roomId);
    if (room) {
      room.users.delete(socket.id);
      socket.leave(roomId);
      
      console.log(`User ${socket.id} left room ${roomId}`);
      
      socket.to(roomId).emit('user-left', {
        userId: socket.id,
        userCount: room.users.size
      });
      
      if (room.users.size === 0) {
        rooms.delete(roomId);
        console.log(`Room ${roomId} deleted (no users)`);
      }
    }
  });

  socket.on('draw-action', (data) => {
    const { roomId, action } = data;
    const room = rooms.get(roomId);
    
    if (room) {
      if (!action.isTemporary) {
        room.drawingHistory.push(action);
      }
      
      socket.to(roomId).emit('remote-draw-action', {
        action,
        userId: socket.id
      });
    }
  });

  socket.on('undo-action', (data) => {
    const { roomId, actionIndex } = data;
    socket.to(roomId).emit('remote-undo', { actionIndex, userId: socket.id });
  });

  socket.on('redo-action', (data) => {
    const { roomId, actionIndex } = data;
    socket.to(roomId).emit('remote-redo', { actionIndex, userId: socket.id });
  });

  socket.on('clear-canvas', (roomId) => {
    const room = rooms.get(roomId);
    if (room) {
      room.drawingHistory = [];
      socket.to(roomId).emit('remote-clear-canvas');
    }
  });

  socket.on('disconnect', () => {
    console.log('A user disconnected:', socket.id);
    
    rooms.forEach((room, roomId) => {
      if (room.users.has(socket.id)) {
        room.users.delete(socket.id);
        
        socket.to(roomId).emit('user-left', {
          userId: socket.id,
          userCount: room.users.size
        });
        
        if (room.users.size === 0) {
          rooms.delete(roomId);
          console.log(`Room ${roomId} deleted (no users)`);
        }
      }
    });
  });
});

const PORT = process.env.PORT || 3001;

server.listen(PORT, () => {
  console.log(`Whiteboard server running on port ${PORT}`);
  console.log(`Socket.io server ready`);
});
