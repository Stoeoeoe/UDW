using Unity.Pipeline.Commands;
using UnityEditor;

namespace Core.World.Editor
{
    /// <summary>Dev-only command to mute or unmute the Unity Editor Game View audio during automated tests.</summary>
    public static class AudioDebugCommands
    {
        [CliCommand("set_audio_mute", "Mute or unmute Editor audio (music and SFX) during testing", MainThreadRequired = true)]
        public static object SetAudioMute(
            [CliArg("muted", "True to mute, false to unmute", Required = true)] bool muted)
        {
            EditorUtility.audioMasterMute = muted;
            return new { muted = EditorUtility.audioMasterMute };
        }
    }
}
