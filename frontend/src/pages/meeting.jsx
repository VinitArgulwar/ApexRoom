import { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import socket, { sendChatMessage } from "../socket";
import { apiRequest, getAuthToken, getUserId } from "../api";
import { API_BASE_URL } from "../../config";
import { useAuth } from "../context/AuthContext";
import "./meeting.css";

function RemoteVideoTile({ participant }) {
    const videoRef = useRef(null);

    useEffect(() => {
        const videoEl = videoRef.current;
        if (videoEl && participant.stream) {
            videoEl.srcObject = participant.stream;
            videoEl.play().catch(() => {});
        }
    }, [participant.stream]);

    const showPlaceholder = !participant.stream || participant.isCameraOff;

    return (
        <div className="video-card remote-card">
            {showPlaceholder && (
                <div className="video-placeholder">
                    <div className="placeholder-avatar">👤</div>
                    <p className="placeholder-title">{participant.userName || "Participant"}</p>
                    <p className="placeholder-subtitle">
                        {participant.isCameraOff ? "Camera is off" : "Connecting video..."}
                    </p>
                </div>
            )}
            <video
                ref={videoRef}
                autoPlay
                playsInline
                className={`meeting-video ${showPlaceholder ? "video-hidden" : ""}`}
            />
            <div className="video-overlay-bottom">
                <div className="participant-chip">
                    <span className="user-icon">👤</span>
                    <span className="user-name">{participant.userName || "Participant"}</span>
                </div>
                <div className="video-status-pills">
                    {participant.isMuted && (
                        <span className="status-badge muted">Muted</span>
                    )}
                    <span className={`status-badge ${participant.isCameraOff ? "camera-off" : "live"}`}>
                        {participant.isCameraOff ? "Camera Off" : "● Active"}
                    </span>
                </div>
            </div>
        </div>
    );
}

function Meeting() {
    const { user } = useAuth();
    const localVideoRef = useRef(null);

    const peersRef = useRef({});
    const localStreamRef = useRef(null);
    const candidateQueuesRef = useRef({});
    const screenStreamRef = useRef(null);
    const mediaRecorderRef = useRef(null);
    const recordedChunksRef = useRef([]);
    const recordingStreamRef = useRef(null);
    const recordingTimerRef = useRef(null);
    const recordingUploadPromiseRef = useRef(null);
    const localUserNameRef = useRef(user?.name || localStorage.getItem("apexroom-user-name") || "Participant");
    const isChatOpenRef = useRef(false);
    const chatListRef = useRef(null);
    const recognitionRef = useRef(null);
    const isMutedRef = useRef(false);
    const isUnmountedRef = useRef(false);
    const hasJoinedRoomRef = useRef(false);

    const [isMuted, setIsMuted] = useState(false);
    const [isCameraOff, setIsCameraOff] = useState(false);
    const [isRemoteMuted, setIsRemoteMuted] = useState(false);
    const [isRemoteCameraOff, setIsRemoteCameraOff] = useState(false);
    const [hasRemoteParticipant, setHasRemoteParticipant] = useState(false);
    const [isScreenSharing, setIsScreenSharing] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [recordingSeconds, setRecordingSeconds] = useState(0);
    const [recordingStatusText, setRecordingStatusText] = useState("");
    const [meetingStatus, setMeetingStatus] = useState("scheduled");
    const [isHost, setIsHost] = useState(false);

    const isCameraOffRef = useRef(isCameraOff);

    useEffect(() => {
        isMutedRef.current = isMuted;
    }, [isMuted]);

    useEffect(() => {
        isCameraOffRef.current = isCameraOff;
    }, [isCameraOff]);

    // Join Flow States: 'loading' | 'name_entry' | 'waiting' | 'rejected' | 'joined' | 'error'
    const [joinStage, setJoinStage] = useState("loading");
    const [meetingTitle, setMeetingTitle] = useState("Quick Meeting");
    const [userName, setUserName] = useState(() => user?.name || localStorage.getItem("apexroom-user-name") || "");
    const [participants, setParticipants] = useState([]);
    const [pendingRequests, setPendingRequests] = useState([]);
    const [errorMessage, setErrorMessage] = useState("");

    // Group Chat States
    const [isChatOpen, setIsChatOpen] = useState(false);
    const [chatMessages, setChatMessages] = useState([]);
    const [chatInput, setChatInput] = useState("");
    const [unreadCount, setUnreadCount] = useState(0);

    const { meetingId } = useParams();
    const navigate = useNavigate();

    useEffect(() => {
        if (userName.trim()) {
            localUserNameRef.current = userName.trim();
        }
    }, [userName]);

    useEffect(() => {
        isChatOpenRef.current = isChatOpen;
        if (isChatOpen) {
            setUnreadCount(0);
            if (chatListRef.current) {
                chatListRef.current.scrollTop = chatListRef.current.scrollHeight;
            }
        }
    }, [isChatOpen, chatMessages.length]);

    // Live browser SpeechRecognition for meeting transcript (Option B)
    useEffect(() => {
        isMutedRef.current = isMuted;

        const SpeechRecognition =
            window.SpeechRecognition || window.webkitSpeechRecognition;

        if (!SpeechRecognition || joinStage !== "joined" || isMuted) {
            if (recognitionRef.current) {
                try {
                    recognitionRef.current.onend = null;
                    recognitionRef.current.stop();
                } catch {
                    // ignore
                }
                recognitionRef.current = null;
            }
            return;
        }

        let isCancelled = false;
        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = false;
        recognition.lang = "en-US";

        recognition.onresult = (event) => {
            for (let i = event.resultIndex; i < event.results.length; i += 1) {
                const result = event.results[i];
                if (result.isFinal) {
                    const text = result[0]?.transcript?.trim();
                    if (text) {
                        socket.emit("transcript-chunk", {
                            meetingId,
                            speaker: localUserNameRef.current || "Participant",
                            text
                        });
                    }
                }
            }
        };

        recognition.onerror = (event) => {
            if (event.error === "not-allowed" || event.error === "service-not-allowed") {
                isCancelled = true;
            }
        };

        recognition.onend = () => {
            if (!isCancelled && !isMutedRef.current) {
                try {
                    recognition.start();
                } catch {
                    // ignore restart errors
                }
            }
        };

        try {
            recognition.start();
            recognitionRef.current = recognition;
        } catch {
            // ignore if browser blocks start
        }

        return () => {
            isCancelled = true;
            try {
                recognition.onend = null;
                recognition.stop();
            } catch {
                // ignore
            }
            recognitionRef.current = null;
        };
    }, [joinStage, isMuted, meetingId]);

    const replaceTrackForAllPeers = async (kind, newTrack) => {
        const peers = Object.values(peersRef.current);
        await Promise.all(
            peers.map(async (peer) => {
                const sender = peer.getSenders().find((s) => s.track?.kind === kind);
                if (sender) {
                    await sender.replaceTrack(newTrack);
                } else if (localStreamRef.current) {
                    peer.addTrack(newTrack, localStreamRef.current);
                }
            })
        );
    };

    const upsertParticipant = (socketId, updates) => {
        setParticipants((prev) => {
            const exists = prev.some((p) => p.socketId === socketId);
            if (!exists) {
                return [
                    ...prev,
                    {
                        socketId,
                        userName: "Participant",
                        stream: null,
                        isMuted: false,
                        isCameraOff: false,
                        ...updates
                    }
                ];
            }
            return prev.map((p) =>
                p.socketId === socketId ? { ...p, ...updates } : p
            );
        });
    };

    const removeParticipant = (socketId) => {
        if (peersRef.current[socketId]) {
            peersRef.current[socketId].close();
            delete peersRef.current[socketId];
        }
        delete candidateQueuesRef.current[socketId];
        setParticipants((prev) => prev.filter((p) => p.socketId !== socketId));
    };

    const closeAllPeers = () => {
        Object.values(peersRef.current).forEach((peer) => peer.close());
        peersRef.current = {};
        candidateQueuesRef.current = {};
        setParticipants([]);
    };

    const createPeerConnection = (remoteSocketId, remoteName) => {
        if (peersRef.current[remoteSocketId]) {
            if (remoteName) {
                upsertParticipant(remoteSocketId, { userName: remoteName });
            }
            return peersRef.current[remoteSocketId];
        }

        const peer = new RTCPeerConnection({
            iceServers: [
                {
                    urls: "stun:stun.l.google.com:19302"
                }
            ]
        });

        peersRef.current[remoteSocketId] = peer;
        upsertParticipant(remoteSocketId, {
            userName: remoteName || "Participant"
        });

        peer.onicecandidate = (event) => {
            if (event.candidate) {
                socket.emit("ice-candidate", {
                    to: remoteSocketId,
                    meetingId,
                    candidate: event.candidate
                });
            }
        };

        peer.ontrack = (event) => {
            const incomingStream = event.streams?.[0] || new MediaStream([event.track]);
            upsertParticipant(remoteSocketId, {
                stream: incomingStream
            });
        };

        const stream = localStreamRef.current;
        const screenTrack = screenStreamRef.current?.getVideoTracks()[0];

        if (stream) {
            stream.getAudioTracks().forEach((track) => {
                peer.addTrack(track, stream);
            });

            if (screenTrack) {
                peer.addTrack(screenTrack, screenStreamRef.current);
            } else if (stream.getVideoTracks().length > 0) {
                stream.getVideoTracks().forEach((track) => {
                    peer.addTrack(track, stream);
                });
            } else {
                peer.addTransceiver("video", { direction: "recvonly" });
            }
        } else {
            peer.addTransceiver("audio", { direction: "recvonly" });
            peer.addTransceiver("video", { direction: "recvonly" });
        }

        return peer;
    };

    const stopScreenShare = async () => {
        if (screenStreamRef.current) {
            screenStreamRef.current.getTracks().forEach((track) => track.stop());
            screenStreamRef.current = null;
        }

        try {
            const oldStream = localStreamRef.current;
            const videoTrack = oldStream ? oldStream.getVideoTracks()[0] : null;

            const cameraTrack = cameraStream.getVideoTracks()[0];
            await replaceTrackForAllPeers("video", cameraTrack);

            if (localVideoRef.current && oldStream) {
                localVideoRef.current.srcObject = oldStream;
            }
        } catch (err) {
            console.error("Error restoring camera after screen share:", err);
        }

        setIsScreenSharing(false);
    };

    const toggleScreenShare = async () => {
        if (isScreenSharing) {
            await stopScreenShare();
            return;
        }

        try {
            const screenStream = await navigator.mediaDevices.getDisplayMedia({
                video: true
            });

            screenStreamRef.current = screenStream;
            const screenTrack = screenStream.getVideoTracks()[0];

            await replaceTrackForAllPeers("video", screenTrack);

            if (localVideoRef.current) {
                localVideoRef.current.srcObject = screenStream;
            }

            setIsScreenSharing(true);

            screenTrack.onended = () => {
                stopScreenShare();
            };

        } catch (error) {
            console.error("Error sharing screen:", error);
            setIsScreenSharing(false);
        }
    };

    const formatRecordingTime = (totalSeconds) => {
        const mins = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
        const secs = String(totalSeconds % 60).padStart(2, "0");
        return `${mins}:${secs}`;
    };

    const stopRecording = () => {
        if (recordingTimerRef.current) {
            clearInterval(recordingTimerRef.current);
            recordingTimerRef.current = null;
        }

        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
            mediaRecorderRef.current.stop();
        } else {
            if (recordingStreamRef.current) {
                recordingStreamRef.current.getTracks().forEach((track) => track.stop());
                recordingStreamRef.current = null;
            }
            setIsRecording(false);
            setRecordingSeconds(0);
        }
    };

    const toggleRecording = async () => {
        if (!isHost) return;

        if (isRecording) {
            stopRecording();
            return;
        }

        try {
            const displayStream = await navigator.mediaDevices.getDisplayMedia({
                video: true,
                audio: true
            });

            recordingStreamRef.current = displayStream;

            const tracks = [...displayStream.getVideoTracks()];
            const displayAudioTracks = displayStream.getAudioTracks();
            const micAudioTracks = localStreamRef.current
                ?.getAudioTracks()
                .filter((track) => track.readyState === "live") || [];

            let audioContext = null;
            if (displayAudioTracks.length > 0 && micAudioTracks.length > 0) {
                audioContext = new AudioContext();
                const destination = audioContext.createMediaStreamDestination();
                const displaySource = audioContext.createMediaStreamSource(
                    new MediaStream([displayAudioTracks[0]])
                );
                const micSource = audioContext.createMediaStreamSource(
                    new MediaStream([micAudioTracks[0]])
                );
                displaySource.connect(destination);
                micSource.connect(destination);
                tracks.push(...destination.stream.getAudioTracks());
            } else if (displayAudioTracks.length > 0) {
                tracks.push(displayAudioTracks[0]);
            } else if (micAudioTracks.length > 0) {
                tracks.push(micAudioTracks[0]);
            }

            const combinedStream = new MediaStream(tracks);
            const mimeType = [
                "video/webm;codecs=vp9,opus",
                "video/webm;codecs=vp8,opus",
                "video/webm"
            ].find((type) => MediaRecorder.isTypeSupported(type));

            const recorder = mimeType
                ? new MediaRecorder(combinedStream, { mimeType })
                : new MediaRecorder(combinedStream);

            recordedChunksRef.current = [];
            mediaRecorderRef.current = recorder;

            recorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) {
                    recordedChunksRef.current.push(event.data);
                }
            };

            recorder.onstop = () => {
                if (recordingTimerRef.current) {
                    clearInterval(recordingTimerRef.current);
                    recordingTimerRef.current = null;
                }

                if (audioContext) {
                    audioContext.close().catch(() => {});
                }

                if (recordingStreamRef.current) {
                    recordingStreamRef.current.getTracks().forEach((track) => track.stop());
                    recordingStreamRef.current = null;
                }

                const chunks = [...recordedChunksRef.current];
                recordedChunksRef.current = [];
                mediaRecorderRef.current = null;
                setIsRecording(false);
                setRecordingSeconds(0);

                if (chunks.length > 0) {
                    const blob = new Blob(chunks, {
                        type: mimeType || "video/webm"
                    });

                    const uploadPromise = (async () => {
                        setRecordingStatusText("Saving recording to server...");
                        try {
                            const token = getAuthToken();
                            const response = await fetch(
                                `${API_BASE_URL}/api/meetings/${meetingId}/recordings`,
                                {
                                    method: "POST",
                                    headers: {
                                        "Content-Type": "video/webm",
                                        "x-host-id": getUserId(),
                                        ...(token ? { Authorization: `Bearer ${token}` } : {})
                                    },
                                    body: blob
                                }
                            );

                            if (!response.ok) {
                                throw new Error("Upload failed");
                            }

                            setRecordingStatusText("Saved to server");
                            setTimeout(() => setRecordingStatusText(""), 4000);
                        } catch (uploadError) {
                            console.error("Failed to save recording to server:", uploadError);
                            setRecordingStatusText("Failed to save recording");
                            setTimeout(() => setRecordingStatusText(""), 5000);
                        } finally {
                            recordingUploadPromiseRef.current = null;
                        }
                    })();

                    recordingUploadPromiseRef.current = uploadPromise;
                }
            };

            const videoTrack = displayStream.getVideoTracks()[0];
            if (videoTrack) {
                videoTrack.onended = () => {
                    stopRecording();
                };
            }

            recorder.start(1000);
            setIsRecording(true);
            setRecordingSeconds(0);
            recordingTimerRef.current = setInterval(() => {
                setRecordingSeconds((prev) => prev + 1);
            }, 1000);
        } catch (error) {
            console.error("Error starting screen recording:", error);
            if (recordingStreamRef.current) {
                recordingStreamRef.current.getTracks().forEach((track) => track.stop());
                recordingStreamRef.current = null;
            }
            setIsRecording(false);
            setRecordingSeconds(0);
        }
    };

    const leaveMeeting = async () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
            const recorder = mediaRecorderRef.current;
            await new Promise((resolve) => {
                recorder.addEventListener("stop", resolve, { once: true });
                stopRecording();
            });
        }

        if (recordingUploadPromiseRef.current) {
            await recordingUploadPromiseRef.current;
        }

        if (isHost) {
            try {
                const data = await apiRequest(`/api/meetings/${meetingId}/end`, {
                    method: "PATCH",
                    body: JSON.stringify({ hostId: getUserId() })
                });
                if (data?.meeting?.status) {
                    setMeetingStatus(data.meeting.status);
                }
            } catch (error) {
                console.error("Unable to end meeting:", error);
            }
        }

        if (screenStreamRef.current) {
            screenStreamRef.current.getTracks().forEach((track) => track.stop());
            screenStreamRef.current = null;
        }

        if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach((track) => track.stop());
            localStreamRef.current = null;
        }

        closeAllPeers();

        if (recognitionRef.current) {
            try {
                recognitionRef.current.onend = null;
                recognitionRef.current.stop();
            } catch {
                // ignore
            }
            recognitionRef.current = null;
        }

        socket.emit("leave-room", meetingId);
        socket.disconnect();
        navigate(isHost ? `/summary/${meetingId}` : "/dashboard");
    };

    const toggleMute = async () => {
        const stream = localStreamRef.current;
        if (!stream) return;

        const audioTrack = stream.getAudioTracks()[0];

        // MICROPHONE OFF
        if (!isMuted) {
            if (audioTrack) audioTrack.stop();

            setIsMuted(true);
            socket.emit("mic-status", {
                meetingId,
                isMuted: true
            });
            return;
        }

        // MICROPHONE ON
        try {
            const newStream = await navigator.mediaDevices.getUserMedia({
                video: false,
                audio: true
            });

            const newAudioTrack = newStream.getAudioTracks()[0];
            await replaceTrackForAllPeers("audio", newAudioTrack);

            const oldStream = localStreamRef.current;
            const videoTracks = oldStream ? oldStream.getVideoTracks() : [];

            const updatedStream = new MediaStream([
                ...videoTracks,
                newAudioTrack
            ]);

            localStreamRef.current = updatedStream;

            if (localVideoRef.current && !isScreenSharing) {
                localVideoRef.current.srcObject = updatedStream;
            }

            socket.emit("mic-status", {
                meetingId,
                isMuted: false
            });
            setIsMuted(false);

        } catch (error) {
            console.error("Error turning microphone back on:", error);
        }
    };

    const toggleCamera = async () => {
        const stream = localStreamRef.current;
        if (!stream) return;

        const videoTrack = stream.getVideoTracks()[0];

        // CAMERA OFF
        if (!isCameraOff) {
            if (videoTrack) videoTrack.stop();

            setIsCameraOff(true);
            socket.emit("camera-status", {
                meetingId,
                isCameraOff: true
            });
            return;
        }

        // CAMERA ON
        try {
            const newStream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: false
            });

            const newVideoTrack = newStream.getVideoTracks()[0];
            if (!isScreenSharing) {
                await replaceTrackForAllPeers("video", newVideoTrack);
            }

            const oldStream = localStreamRef.current;
            const audioTracks = oldStream ? oldStream.getAudioTracks() : [];

            const updatedStream = new MediaStream([
                ...audioTracks,
                newVideoTrack
            ]);

            localStreamRef.current = updatedStream;

            if (localVideoRef.current && !isScreenSharing) {
                localVideoRef.current.srcObject = updatedStream;
            }

            socket.emit("camera-status", {
                meetingId,
                isCameraOff: false
            });

            setIsCameraOff(false);

        } catch (error) {
            console.error("Error turning camera back on:", error);
        }
    };

    // Helper to start WebRTC session and media stream
    const startWebRTCSession = async (currentUserName) => {
        localUserNameRef.current = currentUserName || "Participant";

        let stream = null;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: true
            });
        } catch (err) {
            console.warn("Camera+mic unavailable, trying audio-only:", err.message);
            try {
                stream = await navigator.mediaDevices.getUserMedia({
                    video: false,
                    audio: true
                });
                setIsCameraOff(true);
            } catch (audioErr) {
                console.warn("Audio unavailable, joining as receive-only:", audioErr.message);
                setIsCameraOff(true);
                setIsMuted(true);
            }
        }

        if (isUnmountedRef.current) {
            if (stream) {
                stream.getTracks().forEach((track) => track.stop());
            }
            return;
        }

        if (stream) {
            localStreamRef.current = stream;
            if (localVideoRef.current) {
                localVideoRef.current.srcObject = stream;
            }
        }

        hasJoinedRoomRef.current = true;
        if (!socket.connected) socket.connect();
        socket.emit("join-room", {
            meetingId,
            userName: localUserNameRef.current
        });
    };

    const handleSendChat = (e) => {
        e.preventDefault();
        const trimmed = chatInput.trim();
        if (!trimmed) return;

        const senderName = localUserNameRef.current || (isHost ? "Host" : "You");
        sendChatMessage({
            meetingId,
            userName: senderName,
            message: trimmed
        });

        setChatMessages((prev) => [
            ...prev,
            {
                id: `local-${Date.now()}-${Math.random()}`,
                userName: senderName,
                message: trimmed,
                timestamp: Date.now(),
                isLocal: true
            }
        ]);
        setChatInput("");
    };

    // Initial check: determine if user is host or participant
    useEffect(() => {
        let isMounted = true;

        const checkMeeting = async () => {
            try {
                const meetingData = await apiRequest(`/api/meetings/${meetingId}`);
                const currentMeeting = meetingData.meeting;

                if (!currentMeeting) {
                    throw new Error("Meeting not found.");
                }

                if (["completed", "cancelled"].includes(currentMeeting.status)) {
                    throw new Error(`This meeting has been ${currentMeeting.status}.`);
                }

                if (currentMeeting.title) {
                    setMeetingTitle(currentMeeting.title);
                }

                setMeetingStatus(currentMeeting.status);
                const userIsHost = currentMeeting.hostId === getUserId();
                setIsHost(userIsHost);

                if (userIsHost) {
                    // Host enters directly
                    const joinedMeeting = await apiRequest("/api/meetings/join", {
                        method: "POST",
                        body: JSON.stringify({ meetingId, userId: getUserId() })
                    });
                    if (joinedMeeting?.status) setMeetingStatus(joinedMeeting.status);

                    if (isMounted) {
                        setJoinStage("joined");
                        await startWebRTCSession(user?.name || "Host");
                    }
                } else {
                    // Participant must enter name and request admission
                    if (isMounted) {
                        setJoinStage("name_entry");
                    }
                }
            } catch (err) {
                console.error("Check meeting error:", err);
                if (isMounted) {
                    setErrorMessage(err.message || "Unable to join meeting");
                    setJoinStage("error");
                }
            }
        };

        checkMeeting();

        return () => {
            isMounted = false;
        };
    }, [meetingId]);

    // Socket event listeners for signaling, chat, and join requests
    useEffect(() => {
        isUnmountedRef.current = false;

        const drainCandidateQueue = async (socketId, peer) => {
            const queue = candidateQueuesRef.current[socketId];
            if (!queue?.length) return;

            while (queue.length > 0) {
                const queuedCandidate = queue.shift();
                await peer.addIceCandidate(new RTCIceCandidate(queuedCandidate));
            }
        };

        const handleUserJoined = async ({ userName: joinedName, socketId }) => {
            if (!socketId || socketId === socket.id) return;

            socket.emit("camera-status", {
                meetingId,
                isCameraOff: isCameraOffRef.current
            });
            socket.emit("mic-status", {
                meetingId,
                isMuted: isMutedRef.current
            });

            const peer = createPeerConnection(socketId, joinedName);

            try {
                const offer = await peer.createOffer();
                await peer.setLocalDescription(offer);

                socket.emit("offer", {
                    to: socketId,
                    meetingId,
                    offer,
                    userName: localUserNameRef.current
                });
            } catch (err) {
                console.error("Error creating offer:", err);
            }
        };

        const handleOffer = async ({ from, offer, userName: senderName }) => {
            if (!from || from === socket.id || !offer) return;

            const peer = createPeerConnection(from, senderName);

            try {
                if (peer.signalingState !== "stable") {
                    const isPolite = socket.id < from;
                    if (!isPolite) return;
                    await Promise.all([
                        peer.setLocalDescription({ type: "rollback" }),
                        peer.setRemoteDescription(new RTCSessionDescription(offer))
                    ]);
                } else {
                    await peer.setRemoteDescription(new RTCSessionDescription(offer));
                }

                await drainCandidateQueue(from, peer);

                const answer = await peer.createAnswer();
                await peer.setLocalDescription(answer);

                socket.emit("answer", {
                    to: from,
                    meetingId,
                    answer,
                    userName: localUserNameRef.current
                });
            } catch (err) {
                console.error("Error handling offer:", err);
            }
        };

        const handleAnswer = async ({ from, answer, userName: senderName }) => {
            if (!from || !answer) return;
            const peer = peersRef.current[from];
            if (!peer) return;

            if (senderName) {
                upsertParticipant(from, { userName: senderName });
            }

            try {
                await peer.setRemoteDescription(new RTCSessionDescription(answer));
                await drainCandidateQueue(from, peer);
            } catch (err) {
                console.error("Error handling answer:", err);
            }
        };

        const handleIceCandidate = async ({ from, candidate }) => {
            if (!from || !candidate) return;
            const peer = peersRef.current[from];

            if (!peer || !peer.remoteDescription) {
                if (!candidateQueuesRef.current[from]) {
                    candidateQueuesRef.current[from] = [];
                }
                candidateQueuesRef.current[from].push(candidate);
                return;
            }

            try {
                await peer.addIceCandidate(new RTCIceCandidate(candidate));
            } catch (err) {
                console.error("Error adding ICE candidate:", err);
            }
        };

        const handleUserLeft = (payload) => {
            const leftSocketId = typeof payload === "string" ? payload : payload?.socketId;
            if (leftSocketId) {
                removeParticipant(leftSocketId);
            }
        };

        const handleCameraStatus = ({ socketId, isCameraOff: remoteCameraOff }) => {
            if (!socketId) return;
            upsertParticipant(socketId, { isCameraOff: Boolean(remoteCameraOff) });
        };

        const handleMicStatus = ({ socketId, isMuted: remoteMuted }) => {
            if (!socketId) return;
            upsertParticipant(socketId, { isMuted: Boolean(remoteMuted) });
        };

        const handleChatMessage = (msg) => {
            if (!msg?.message) return;
            setChatMessages((prev) => [
                ...prev,
                {
                    id: msg.id || `${msg.senderSocketId}-${msg.timestamp}`,
                    userName: msg.userName || "Participant",
                    message: msg.message,
                    timestamp: msg.timestamp || Date.now(),
                    isLocal: false
                }
            ]);

            if (!isChatOpenRef.current) {
                setUnreadCount((count) => count + 1);
            }
        };

        // Host receives a knock/request from a participant
        const handleJoinRequest = (requestData) => {
            setPendingRequests((prev) => {
                const exists = prev.some((r) => r.participantSocketId === requestData.participantSocketId);
                if (exists) return prev;
                return [...prev, requestData];
            });
        };

        // Participant cancelled their request
        const handleJoinRequestCancelled = ({ participantSocketId }) => {
            setPendingRequests((prev) =>
                prev.filter((r) => r.participantSocketId !== participantSocketId)
            );
        };

        // Participant admitted by host
        const handleJoinAccepted = async () => {
            try {
                const joinedMeeting = await apiRequest("/api/meetings/join", {
                    method: "POST",
                    body: JSON.stringify({ meetingId, userId: getUserId() })
                });
                if (joinedMeeting?.status) setMeetingStatus(joinedMeeting.status);

                setJoinStage("joined");
                await startWebRTCSession(localUserNameRef.current || "Participant");
            } catch (error) {
                console.error("Error joining meeting after admit:", error);
                setErrorMessage("Failed to enter room. Please try again.");
                setJoinStage("error");
            }
        };

        // Participant rejected by host
        const handleJoinRejected = () => {
            setJoinStage("rejected");
            socket.disconnect();
        };

        const handleSocketReconnect = () => {
            if (hasJoinedRoomRef.current) {
                socket.emit("join-room", {
                    meetingId,
                    userName: localUserNameRef.current
                });
            }
        };

        socket.on("connect", handleSocketReconnect);
        socket.on("user-joined", handleUserJoined);
        socket.on("offer", handleOffer);
        socket.on("answer", handleAnswer);
        socket.on("ice-candidate", handleIceCandidate);
        socket.on("user-left", handleUserLeft);
        socket.on("camera-status", handleCameraStatus);
        socket.on("mic-status", handleMicStatus);
        socket.on("chat-message", handleChatMessage);

        socket.on("join-request", handleJoinRequest);
        socket.on("join-request-cancelled", handleJoinRequestCancelled);
        socket.on("join-accepted", handleJoinAccepted);
        socket.on("join-rejected", handleJoinRejected);

        return () => {
            isUnmountedRef.current = true;

            socket.off("connect", handleSocketReconnect);
            socket.off("user-joined", handleUserJoined);
            socket.off("offer", handleOffer);
            socket.off("answer", handleAnswer);
            socket.off("ice-candidate", handleIceCandidate);
            socket.off("user-left", handleUserLeft);
            socket.off("camera-status", handleCameraStatus);
            socket.off("mic-status", handleMicStatus);
            socket.off("chat-message", handleChatMessage);

            socket.off("join-request", handleJoinRequest);
            socket.off("join-request-cancelled", handleJoinRequestCancelled);
            socket.off("join-accepted", handleJoinAccepted);
            socket.off("join-rejected", handleJoinRejected);

            if (localStreamRef.current) {
                localStreamRef.current.getTracks().forEach((track) => track.stop());
                localStreamRef.current = null;
            }

            if (screenStreamRef.current) {
                screenStreamRef.current.getTracks().forEach((track) => track.stop());
                screenStreamRef.current = null;
            }

            stopRecording();
            closeAllPeers();

            if (hasJoinedRoomRef.current) {
                socket.emit("leave-room", meetingId);
                hasJoinedRoomRef.current = false;
            }
        };
    }, [meetingId]);

    // Participant submits name to request entry
    const handleAskToJoin = (e) => {
        e.preventDefault();
        const trimmed = userName.trim();
        if (!trimmed) return;

        localStorage.setItem("apexroom-user-name", trimmed);

        if (!socket.connected) socket.connect();
        socket.emit("request-to-join", {
            meetingId,
            userName: trimmed,
            userId: getUserId()
        });

        setJoinStage("waiting");
    };

    // Participant cancels their request while in waiting room
    const handleCancelRequest = () => {
        socket.emit("cancel-join-request", { meetingId });
        socket.disconnect();
        setJoinStage("name_entry");
    };

    // Host admits a participant
    const handleAdmit = (req) => {
        socket.emit("accept-join", {
            participantSocketId: req.participantSocketId,
            meetingId
        });
        setPendingRequests((prev) =>
            prev.filter((r) => r.participantSocketId !== req.participantSocketId)
        );
    };

    // Host rejects a participant
    const handleReject = (req) => {
        socket.emit("reject-join", {
            participantSocketId: req.participantSocketId,
            meetingId
        });
        setPendingRequests((prev) =>
            prev.filter((r) => r.participantSocketId !== req.participantSocketId)
        );
    };

    // -------------------------------------------------------------
    // RENDER: LOADING VIEW
    // -------------------------------------------------------------
    if (joinStage === "loading") {
        return (
            <div className="meeting-page meeting-center-page">
                <div className="meeting-ambient-glow glow-top"></div>
                <div className="meeting-ambient-glow glow-bottom"></div>
                <div className="waiting-card">
                    <div className="radar-spinner"></div>
                    <h2>Connecting to ApexRoom...</h2>
                    <p className="waiting-subtitle">Checking room status and permissions</p>
                </div>
            </div>
        );
    }

    // -------------------------------------------------------------
    // RENDER: NAME ENTRY VIEW (Before requesting entry)
    // -------------------------------------------------------------
    if (joinStage === "name_entry") {
        return (
            <div className="meeting-page meeting-center-page">
                <div className="meeting-ambient-glow glow-top"></div>
                <div className="meeting-ambient-glow glow-bottom"></div>

                <div className="join-form-card">
                    <div className="join-card-header">
                        <div className="meeting-logo-mark">A</div>
                        <h2>{meetingTitle || "Join ApexRoom"}</h2>
                        <span className="room-pill">Room #{meetingId}</span>
                    </div>

                    <form onSubmit={handleAskToJoin} className="name-entry-form">
                        <label htmlFor="user-name-input" className="input-label">
                            Enter Your Name
                        </label>
                        <div className="input-field-wrapper">
                            <span className="input-icon">👤</span>
                            <input
                                id="user-name-input"
                                type="text"
                                className="name-input"
                                placeholder="e.g. Alex Smith"
                                value={userName}
                                onChange={(e) => setUserName(e.target.value)}
                                autoFocus
                                required
                            />
                        </div>
                        <p className="input-hint">
                            The host will see your name and approve your entry.
                        </p>

                        <button
                            type="submit"
                            className="primary-join-btn"
                            disabled={!userName.trim()}
                        >
                            <span>Ask to Join</span>
                            <span className="btn-arrow">→</span>
                        </button>
                    </form>

                    <button
                        type="button"
                        className="text-back-btn"
                        onClick={() => navigate("/dashboard")}
                    >
                        ← Back to Dashboard
                    </button>
                </div>
            </div>
        );
    }

    // -------------------------------------------------------------
    // RENDER: WAITING ROOM VIEW (Waiting for host admission)
    // -------------------------------------------------------------
    if (joinStage === "waiting") {
        return (
            <div className="meeting-page meeting-center-page">
                <div className="meeting-ambient-glow glow-top"></div>
                <div className="meeting-ambient-glow glow-bottom"></div>

                <div className="waiting-card">
                    <div className="radar-wrapper">
                        <div className="radar-circle circle-1"></div>
                        <div className="radar-circle circle-2"></div>
                        <div className="radar-circle circle-3"></div>
                        <div className="radar-core">👤</div>
                    </div>

                    <h2>Waiting for Host to Admit You</h2>
                    <p className="waiting-subtitle">
                        Hi <strong>{userName}</strong>, you’re in the waiting room. The meeting host has been notified of your request.
                    </p>

                    <div className="room-info-pill">
                        <span className="live-indicator"></span>
                        <span>Meeting: <strong>{meetingId}</strong></span>
                    </div>

                    <button
                        className="cancel-request-btn"
                        onClick={handleCancelRequest}
                    >
                        Cancel Request
                    </button>
                </div>
            </div>
        );
    }

    // -------------------------------------------------------------
    // RENDER: REJECTED VIEW
    // -------------------------------------------------------------
    if (joinStage === "rejected") {
        return (
            <div className="meeting-page meeting-center-page">
                <div className="meeting-ambient-glow glow-top"></div>
                <div className="meeting-ambient-glow glow-bottom"></div>

                <div className="waiting-card error-card">
                    <div className="denied-icon-badge">✕</div>
                    <h2>Admission Request Denied</h2>
                    <p className="waiting-subtitle">
                        The host declined your request to join this meeting room.
                    </p>

                    <button
                        className="primary-join-btn"
                        onClick={() => navigate("/dashboard")}
                    >
                        Return to Dashboard
                    </button>
                </div>
            </div>
        );
    }

    // -------------------------------------------------------------
    // RENDER: ERROR VIEW
    // -------------------------------------------------------------
    if (joinStage === "error") {
        return (
            <div className="meeting-page meeting-center-page">
                <div className="meeting-ambient-glow glow-top"></div>
                <div className="meeting-ambient-glow glow-bottom"></div>

                <div className="waiting-card error-card">
                    <div className="denied-icon-badge">⚠️</div>
                    <h2>Unable to Join Meeting</h2>
                    <p className="waiting-subtitle">{errorMessage || "An unexpected error occurred."}</p>

                    <button
                        className="primary-join-btn"
                        onClick={() => navigate("/dashboard")}
                    >
                        Return to Dashboard
                    </button>
                </div>
            </div>
        );
    }

    // -------------------------------------------------------------
    // RENDER: ACTIVE MEETING ROOM
    // -------------------------------------------------------------
    return (
        <div className="meeting-page">
            {/* Ambient background glow */}
            <div className="meeting-ambient-glow glow-top"></div>
            <div className="meeting-ambient-glow glow-bottom"></div>

            {/* Host Knocking Notification Banner / Popups */}
            {isHost && pendingRequests.length > 0 && (
                <div className="host-knocking-container">
                    {pendingRequests.map((req) => (
                        <div key={req.participantSocketId} className="knocking-card">
                            <div className="knocking-info">
                                <div className="knocking-avatar">👤</div>
                                <div>
                                    <h4 className="knocking-name">{req.userName}</h4>
                                    <p className="knocking-sub">wants to join this meeting</p>
                                </div>
                            </div>
                            <div className="knocking-actions">
                                <button
                                    className="admit-btn"
                                    onClick={() => handleAdmit(req)}
                                    title="Admit participant"
                                >
                                    ✓ Admit
                                </button>
                                <button
                                    className="deny-btn"
                                    onClick={() => handleReject(req)}
                                    title="Deny entry"
                                >
                                    ✕ Deny
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* Top Bar Header */}
            <header className="meeting-header">
                <div className="meeting-header-brand">
                    <div className="meeting-logo-mark">A</div>
                    <span className="meeting-logo-text">ApexRoom</span>
                </div>

                <div className="meeting-room-badge">
                    <span className="live-indicator"></span>
                    <span className="room-label">{meetingTitle}</span>
                    <span className="room-code">#{meetingId}</span>
                    <span className="room-status-tag">{isHost ? "Host" : meetingStatus}</span>
                    <span className="room-participants-tag">{participants.length + 1} in room</span>
                    {isRecording && (
                        <span className="room-recording-tag">
                            <span className="recording-dot"></span>
                            REC {formatRecordingTime(recordingSeconds)}
                        </span>
                    )}
                    {!isRecording && recordingStatusText && (
                        <span className="room-status-tag">{recordingStatusText}</span>
                    )}
                </div>

                <div className="meeting-header-actions">
                    <button className="leave-btn" onClick={leaveMeeting}>
                        <span className="leave-btn-icon">✕</span>
                        <span>{isHost ? "End Meeting" : "Leave Meeting"}</span>
                    </button>
                </div>
            </header>

            {/* Video Stage */}
            <main className={`meeting-stage ${isChatOpen ? "with-chat" : ""}`}>
                <div
                    className="video-grid"
                    data-count={participants.length === 0 ? 2 : participants.length + 1}
                >
                    {/* Local Participant */}
                    <div className={`video-card local-card ${isScreenSharing ? "screen-sharing-card" : ""}`}>
                        {isCameraOff && !isScreenSharing && (
                            <div className="video-placeholder">
                                <div className="placeholder-avatar">👤</div>
                                <p className="placeholder-title">Camera is Off</p>
                                <p className="placeholder-subtitle">Click Camera to turn video back on</p>
                            </div>
                        )}
                        <video
                            ref={localVideoRef}
                            autoPlay
                            playsInline
                            muted
                            className={`meeting-video ${isCameraOff && !isScreenSharing ? "video-hidden" : ""} ${isScreenSharing ? "screen-sharing-video" : ""}`}
                        />
                        <div className="video-overlay-bottom">
                            <div className="participant-chip">
                                <span className="user-icon">{isScreenSharing ? "🖥️" : "👤"}</span>
                                <span className="user-name">
                                    {isScreenSharing ? "You (Sharing Screen)" : `${userName || (isHost ? "Host" : "You")} (Local)`}
                                </span>
                            </div>
                            <div className="video-status-pills">
                                {isScreenSharing && (
                                    <span className="status-badge screen-share-badge">
                                        🖥️ Presenting
                                    </span>
                                )}
                                {isMuted && (
                                    <span className="status-badge muted">
                                        <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
                                            <line x1="1" y1="1" x2="23" y2="23" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                                            <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                            <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                            <line x1="12" y1="19" x2="12" y2="23" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                            <line x1="8" y1="23" x2="16" y2="23" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                        </svg>
                                        Muted
                                    </span>
                                )}
                                {!isScreenSharing && (
                                    <span className={`status-badge ${isCameraOff ? "camera-off" : "live"}`}>
                                        {isCameraOff ? "Camera Off" : "● Active"}
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Remote Participants or Waiting Placeholder */}
                    {participants.length === 0 ? (
                        <div className="video-card remote-card">
                            <div className="video-placeholder">
                                <div className="placeholder-avatar">👥</div>
                                <p className="placeholder-title">Waiting for participants</p>
                                <p className="placeholder-subtitle">
                                    Share room code <strong>{meetingId}</strong> to connect
                                </p>
                            </div>
                        </div>
                    ) : (
                        participants.map((participant) => (
                            <RemoteVideoTile
                                key={participant.socketId}
                                participant={participant}
                            />
                        ))
                    )}
                </div>

                {/* Group Chat Panel */}
                {isChatOpen && (
                    <aside className="chat-panel" aria-label="Meeting chat">
                        <div className="chat-panel-header">
                            <div className="chat-panel-title">
                                <span>💬</span>
                                <h3>Room Chat</h3>
                            </div>
                            <button
                                type="button"
                                className="chat-close-btn"
                                onClick={() => setIsChatOpen(false)}
                                aria-label="Close chat"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="chat-messages-list" ref={chatListRef}>
                            {chatMessages.length === 0 ? (
                                <div className="chat-empty-state">
                                    <p>No messages yet.</p>
                                    <span>Send a message to everyone in the room.</span>
                                </div>
                            ) : (
                                chatMessages.map((msg) => (
                                    <div
                                        key={msg.id}
                                        className={`chat-bubble ${msg.isLocal ? "is-local" : "is-remote"}`}
                                    >
                                        <div className="chat-bubble-meta">
                                            <span className="chat-sender">
                                                {msg.isLocal ? "You" : msg.userName}
                                            </span>
                                            <span className="chat-time">
                                                {new Date(msg.timestamp).toLocaleTimeString([], {
                                                    hour: "2-digit",
                                                    minute: "2-digit"
                                                })}
                                            </span>
                                        </div>
                                        <p className="chat-text">{msg.message}</p>
                                    </div>
                                ))
                            )}
                        </div>

                        <form className="chat-input-form" onSubmit={handleSendChat}>
                            <input
                                type="text"
                                className="chat-input"
                                placeholder="Type a message..."
                                value={chatInput}
                                onChange={(e) => setChatInput(e.target.value)}
                                autoComplete="off"
                            />
                            <button
                                type="submit"
                                className="chat-send-btn"
                                disabled={!chatInput.trim()}
                            >
                                Send
                            </button>
                        </form>
                    </aside>
                )}
            </main>

            {/* Bottom Controls Bar */}
            <footer className="meeting-controls-bar">
                <div className="controls-center">
                    {/* Microphone Toggle Button */}
                    <button
                        className={`control-btn toggle-btn ${isMuted ? "is-off is-muted" : "is-active"}`}
                        onClick={toggleMute}
                        title={isMuted ? "Unmute microphone" : "Mute microphone"}
                        aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
                    >
                        <span className="control-btn-icon">
                            {isMuted ? (
                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="2" y1="2" x2="22" y2="22" strokeWidth="2.2" />
                                    <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
                                    <path d="M5 10v2a7 7 0 0 0 12 5" />
                                    <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
                                    <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
                                    <line x1="12" y1="19" x2="12" y2="22" />
                                    <line x1="8" y1="22" x2="16" y2="22" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="9" y="2" width="6" height="12" rx="3" />
                                    <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
                                    <line x1="12" y1="19" x2="12" y2="22" />
                                    <line x1="8" y1="22" x2="16" y2="22" />
                                </svg>
                            )}
                        </span>
                        <span className="control-btn-label">
                            {isMuted ? "Unmute" : "Mute"}
                        </span>
                        {!isMuted && <span className="active-dot"></span>}
                    </button>

                    {/* Camera Toggle Button */}
                    <button
                        className={`control-btn toggle-btn ${isScreenSharing ? "is-disabled" : isCameraOff ? "is-off is-camera-off" : "is-active"}`}
                        onClick={toggleCamera}
                        disabled={isScreenSharing}
                        title={isScreenSharing ? "Cannot toggle camera while sharing screen" : isCameraOff ? "Turn camera on" : "Turn camera off"}
                        aria-label={isCameraOff ? "Turn camera on" : "Turn camera off"}
                    >
                        <span className="control-btn-icon">
                            {isCameraOff ? (
                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="2" y1="2" x2="22" y2="22" strokeWidth="2.2" />
                                    <path d="M10.66 6H14a2 2 0 0 1 2 2v2.34l1 1L22 8v8" />
                                    <path d="M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2l10 10z" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="2" y="5" width="14" height="14" rx="2" />
                                    <polygon points="23 7 16 12 23 17 23 7" fill="currentColor" />
                                </svg>
                            )}
                        </span>
                        <span className="control-btn-label">
                            {isCameraOff ? "Start Video" : "Stop Video"}
                        </span>
                        {!isCameraOff && <span className="active-dot"></span>}
                    </button>

                    {/* Screen Share Toggle Button */}
                    <button
                        className={`control-btn toggle-btn ${isScreenSharing ? "is-screen-sharing is-active-glow" : "is-active"}`}
                        onClick={toggleScreenShare}
                        title={isScreenSharing ? "Stop sharing screen" : "Share your screen"}
                        aria-label={isScreenSharing ? "Stop sharing screen" : "Share your screen"}
                    >
                        <span className="control-btn-icon">
                            {isScreenSharing ? (
                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="2" y="3" width="20" height="14" rx="2" />
                                    <line x1="8" y1="21" x2="16" y2="21" />
                                    <line x1="12" y1="17" x2="12" y2="21" />
                                    <line x1="9" y1="10" x2="15" y2="10" strokeWidth="2.5" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="2" y="3" width="20" height="14" rx="2" />
                                    <line x1="8" y1="21" x2="16" y2="21" />
                                    <line x1="12" y1="17" x2="12" y2="21" />
                                    <polyline points="16 9 12 5 8 9" />
                                    <line x1="12" y1="5" x2="12" y2="13" />
                                </svg>
                            )}
                        </span>
                        <span className="control-btn-label">
                            {isScreenSharing ? "Stop Share" : "Share Screen"}
                        </span>
                        {isScreenSharing && <span className="active-dot screen-dot"></span>}
                    </button>

                    {/* Screen Recording Toggle Button (Host Only) */}
                    {isHost && (
                        <button
                            className={`control-btn toggle-btn ${isRecording ? "is-recording" : "is-active"}`}
                            onClick={toggleRecording}
                            title={isRecording ? "Stop recording and download" : "Record screen"}
                            aria-label={isRecording ? "Stop recording and download" : "Record screen"}
                        >
                            <span className="control-btn-icon">
                                {isRecording ? (
                                    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                                        <rect x="6" y="6" width="12" height="12" rx="2" />
                                    </svg>
                                ) : (
                                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                                        <circle cx="12" cy="12" r="8" />
                                        <circle cx="12" cy="12" r="3.5" fill="#ef4444" stroke="none" />
                                    </svg>
                                )}
                            </span>
                            <span className="control-btn-label">
                                {isRecording ? `Stop (${formatRecordingTime(recordingSeconds)})` : "Record"}
                            </span>
                        </button>
                    )}

                    {/* Chat Toggle Button */}
                    <button
                        className={`control-btn toggle-btn ${isChatOpen ? "is-screen-sharing is-active-glow" : "is-active"}`}
                        onClick={() => setIsChatOpen((prev) => !prev)}
                        title={isChatOpen ? "Close chat" : "Open chat"}
                        aria-label={isChatOpen ? "Close chat" : "Open chat"}
                    >
                        <span className="control-btn-icon">
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                            </svg>
                        </span>
                        <span className="control-btn-label">Chat</span>
                        {!isChatOpen && unreadCount > 0 && (
                            <span className="chat-unread-badge">{unreadCount}</span>
                        )}
                    </button>

                    <div className="controls-separator"></div>

                    {/* Leave Call Button */}
                    <button
                        className="control-btn end-call"
                        onClick={leaveMeeting}
                        title={isHost ? "End meeting" : "Leave meeting"}
                        aria-label={isHost ? "End meeting" : "Leave meeting"}
                    >
                        <span className="control-btn-icon hangup-icon">
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                                <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.28 8.91 7.42 7.25 12 7.25s8.72 1.66 11.71 4.42c.39.39.39 1.02 0 1.41l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.74-1.69-1.36-2.67-1.85-.33-.16-.56-.5-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z" />
                            </svg>
                        </span>
                        <span className="control-btn-label">{isHost ? "End" : "Leave"}</span>
                    </button>
                </div>
            </footer>
        </div>
    );
}

export default Meeting;
