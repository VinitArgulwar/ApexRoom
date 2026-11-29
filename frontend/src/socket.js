import { io } from "socket.io-client";
import { API_BASE_URL } from "../config";

const socket = io(API_BASE_URL, { autoConnect: false });

export const sendChatMessage = (payload) => {
    socket.emit("chat-message", payload);
};

export default socket;
