const { Client, GatewayIntentBits, SlashCommandBuilder, REST, Routes } = require('discord.js');
const { joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus, VoiceConnectionStatus, getVoiceConnection } = require('@discordjs/voice');
const ffmpeg = require('ffmpeg-static');

// Environment variables with fallbacks
const TOKEN = process.env.TOKEN || 'YOUR_BOT_TOKEN_HERE';
const RADIO_URL = process.env.RADIO_URL || 'YOUR_RADIO_URL_HERE';
const CLIENT_ID = process.env.CLIENT_ID || 'YOUR_CLIENT_ID_HERE';

// Bot configuration
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessages
    ]
});

// Global variables for connection management
let currentConnection = null;
let currentPlayer = null;
let isPlaying = false;
let reconnectAttempts = 0;
const maxReconnectAttempts = 5;

// Slash commands definition
const commands = [
    new SlashCommandBuilder()
        .setName('playbalada')
        .setDescription('Start playing Radio Balada stream'),
    new SlashCommandBuilder()
        .setName('stopbalada')
        .setDescription('Stop playing and leave voice channel')
];

// Register slash commands
async function registerCommands() {
    try {
        const rest = new REST({ version: '10' }).setToken(TOKEN);
        
        console.log('Started refreshing application (/) commands.');
        
        await rest.put(
            Routes.applicationCommands(CLIENT_ID),
            { body: commands }
        );
        
        console.log('Successfully reloaded application (/) commands.');
    } catch (error) {
        console.error('Error registering commands:', error);
    }
}

// Create audio resource from radio stream
function createRadioResource() {
    try {
        console.log(`🎵 Creating audio resource from: ${RADIO_URL}`);
        const resource = createAudioResource(RADIO_URL, {
            inputType: 'url',
            inlineVolume: true,
            metadata: {
                title: 'Radio Balada Stream'
            }
        });
        
        // Set volume to 80% for better audibility
        if (resource.volume) {
            resource.volume.setVolume(0.8);
        }
        
        console.log('✅ Audio resource created successfully');
        return resource;
    } catch (error) {
        console.error('❌ Error creating audio resource:', error);
        return null;
    }
}

// Join voice channel and start playing
async function joinAndPlay(interaction) {
    try {
        const member = interaction.member;
        const voiceChannel = member.voice.channel;
        
        if (!voiceChannel) {
            await interaction.reply({
                content: '❌ You need to be in a voice channel to use this command!',
                flags: 64
            });
            return;
        }
        
        // Check if bot is already connected to this channel
        if (currentConnection && currentConnection.joinConfig.channelId === voiceChannel.id && isPlaying) {
            await interaction.reply({
                content: '🎵 Radio Balada is already playing in this channel!',
                flags: 64
            });
            return;
        }
        
        // Stop current connection if exists
        if (currentConnection) {
            currentConnection.destroy();
        }
        
        // Join voice channel
        currentConnection = joinVoiceChannel({
            channelId: voiceChannel.id,
            guildId: interaction.guild.id,
            adapterCreator: interaction.guild.voiceAdapterCreator,
            selfDeaf: false,
            selfMute: false
        });
        
        // Create audio player
        currentPlayer = createAudioPlayer();
        
        // Handle player events
        currentPlayer.on(AudioPlayerStatus.Playing, () => {
            console.log('🎵 Radio Balada is now playing!');
            console.log(`🔊 Audio should now be audible in voice channel: ${voiceChannel.name}`);
            isPlaying = true;
            reconnectAttempts = 0;
        });
        
        currentPlayer.on(AudioPlayerStatus.Idle, () => {
            console.log('⏸️ Player is idle, attempting to restart stream...');
            isPlaying = false;
            
            // Auto-restart stream if connection is still active
            if (currentConnection && currentConnection.state.status !== VoiceConnectionStatus.Destroyed) {
                setTimeout(() => {
                    if (reconnectAttempts < maxReconnectAttempts) {
                        reconnectAttempts++;
                        console.log(`🔄 Reconnection attempt ${reconnectAttempts}/${maxReconnectAttempts}`);
                        restartStream();
                    } else {
                        console.log('❌ Max reconnection attempts reached. Stopping bot.');
                        stopAndLeave();
                    }
                }, 5000); // Wait 5 seconds before reconnecting
            }
        });
        
        currentPlayer.on('error', (error) => {
            console.error('❌ Audio player error:', error);
            isPlaying = false;
            
            // Attempt to restart on error
            if (reconnectAttempts < maxReconnectAttempts) {
                reconnectAttempts++;
                console.log(`🔄 Error recovery attempt ${reconnectAttempts}/${maxReconnectAttempts}`);
                setTimeout(() => restartStream(), 3000);
            }
        });
        
        // Handle connection events
        currentConnection.on(VoiceConnectionStatus.Ready, () => {
            console.log('✅ Voice connection is ready!');
        });
        
        currentConnection.on(VoiceConnectionStatus.Disconnected, async () => {
            console.log('🔌 Voice connection disconnected, attempting to reconnect...');
            try {
                await Promise.race([
                    new Promise((resolve) => currentConnection.on(VoiceConnectionStatus.Signalling, resolve)),
                    new Promise((resolve) => currentConnection.on(VoiceConnectionStatus.Connecting, resolve)),
                    new Promise((resolve, reject) => setTimeout(() => reject(new Error('Connection timeout')), 5000))
                ]);
            } catch (error) {
                console.log('🔄 Reconnection failed, destroying connection...');
                currentConnection.destroy();
                currentConnection = null;
                isPlaying = false;
            }
        });
        
        currentConnection.on('error', (error) => {
            console.error('❌ Voice connection error:', error);
        });
        
        // Subscribe connection to player
        currentConnection.subscribe(currentPlayer);
        
        // Start playing radio stream
        startStream();
        
        await interaction.reply({
            content: `🎵 **Radio Balada Bot** is now playing in ${voiceChannel.name}!\n🔊 Stream: ${RADIO_URL.substring(0, 50)}...`
        });
        
    } catch (error) {
        console.error('❌ Error in joinAndPlay:', error);
        await interaction.reply({
            content: '❌ Failed to join voice channel and start playing. Please try again.',
            flags: 64
        });
    }
}

// Start streaming radio
function startStream() {
    try {
        console.log('🎵 Attempting to start Radio Balada stream...');
        const resource = createRadioResource();
        if (resource && currentPlayer) {
            currentPlayer.play(resource);
            console.log('🎵 Stream playback initiated...');
        } else {
            console.error('❌ Failed to create audio resource or player not available');
            console.log(`📊 Debug info - Resource: ${!!resource}, Player: ${!!currentPlayer}`);
        }
    } catch (error) {
        console.error('❌ Error starting stream:', error);
    }
}

// Restart stream (for reconnection)
function restartStream() {
    if (currentPlayer && currentConnection) {
        console.log('🔄 Restarting stream...');
        startStream();
    }
}

// Stop playing and leave voice channel
function stopAndLeave() {
    try {
        if (currentPlayer) {
            currentPlayer.stop();
            currentPlayer = null;
        }
        
        if (currentConnection) {
            currentConnection.destroy();
            currentConnection = null;
        }
        
        isPlaying = false;
        reconnectAttempts = 0;
        console.log('⏹️ Stopped Radio Balada and left voice channel');
    } catch (error) {
        console.error('❌ Error stopping and leaving:', error);
    }
}

// Bot ready event
client.once('ready', async () => {
    console.log(`🤖 Radio Balada Bot is online as ${client.user.tag}!`);
    console.log(`🔗 Bot ID: ${client.user.id}`);
    console.log(`📻 Radio URL: ${RADIO_URL}`);
    
    // Set bot activity
    client.user.setActivity('Radio Balada 24/7', { type: 'LISTENING' });
    
    // Register slash commands
    await registerCommands();
});

// Handle slash command interactions
client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    
    const { commandName } = interaction;
    
    try {
        switch (commandName) {
            case 'playbalada':
                await joinAndPlay(interaction);
                break;
                
            case 'stopbalada':
                if (!currentConnection) {
                    await interaction.reply({
                        content: '❌ Radio Balada is not currently playing!',
                        flags: 64
                    });
                    return;
                }
                
                stopAndLeave();
                await interaction.reply({
                    content: '⏹️ **Radio Balada Bot** has stopped playing and left the voice channel.'
                });
                break;
                
            default:
                await interaction.reply({
                    content: '❌ Unknown command!',
                    flags: 64
                });
        }
    } catch (error) {
        console.error('❌ Error handling interaction:', error);
        
        if (!interaction.replied && !interaction.deferred) {
            try {
                await interaction.reply({
                    content: '❌ An error occurred while processing your command. Please try again.',
                    flags: 64
                });
            } catch (replyError) {
                console.error('❌ Failed to reply to interaction:', replyError);
            }
        }
    }
});

// Handle voice state updates (detect if bot is disconnected)
client.on('voiceStateUpdate', (oldState, newState) => {
    // Check if bot was disconnected
    if (oldState.member && oldState.member.id === client.user.id) {
        if (oldState.channel && !newState.channel) {
            console.log('🔌 Bot was disconnected from voice channel');
            stopAndLeave();
        }
    }
});

// Handle process termination
process.on('SIGINT', () => {
    console.log('🛑 Received SIGINT, shutting down gracefully...');
    stopAndLeave();
    client.destroy();
    process.exit(0);
});

process.on('SIGTERM', () => {
    console.log('🛑 Received SIGTERM, shutting down gracefully...');
    stopAndLeave();
    client.destroy();
    process.exit(0);
});

// Handle unhandled errors
process.on('unhandledRejection', (error) => {
    console.error('🚨 Unhandled promise rejection:', error);
});

process.on('uncaughtException', (error) => {
    console.error('🚨 Uncaught exception:', error);
    process.exit(1);
});

// Start the bot
console.log('🚀 Starting Radio Balada Bot...');
console.log('📝 Make sure to set the following environment variables:');
console.log('   - TOKEN: Your Discord bot token');
console.log('   - RADIO_URL: Your radio stream URL');
console.log('   - CLIENT_ID: Your Discord application client ID');

if (TOKEN === 'YOUR_BOT_TOKEN_HERE') {
    console.error('❌ Please set your Discord bot TOKEN in environment variables!');
    process.exit(1);
}

if (RADIO_URL === 'YOUR_RADIO_URL_HERE') {
    console.error('❌ Please set your RADIO_URL in environment variables!');
    process.exit(1);
}

if (CLIENT_ID === 'YOUR_CLIENT_ID_HERE') {
    console.error('❌ Please set your CLIENT_ID in environment variables!');
    process.exit(1);
}

// Login to Discord
client.login(TOKEN).catch((error) => {
    console.error('❌ Failed to login to Discord:', error);
    process.exit(1);
});
