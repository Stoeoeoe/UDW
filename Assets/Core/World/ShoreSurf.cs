using System;
using MoreMountains.Tools;
using UnityEngine;

namespace Core.World
{
    /// <summary>One continuous surf loop for the island, fading inland from its coast.</summary>
    [RequireComponent(typeof(AudioSource))]
    internal sealed class ShoreSurf : MonoBehaviour
    {
        internal const float AudibleRange = 16 * LowResCamera.PixelsPerUnit;
        private const float PeakVolume = 0.12f;

        private CharacterManager _characters;
        private AudioSource _source;
        private AudioClip _noise;
        private float[] _inlandDistances;
        private Vector2Int _size;
        private float _period;
        private Material _oceanMaterial;
        private static readonly int BreakerIntensity = Shader.PropertyToID("_BreakerIntensity");

        internal void Configure(CharacterManager characters, Material oceanMaterial, TerrainHeightField heights, float[] inlandDistances, AudioClip surfLoop)
        {
            _characters = characters;
            _oceanMaterial = oceanMaterial;
            _period = oceanMaterial.GetVector("_ShoreWash").y;
            if (!float.IsFinite(_period) || _period <= 0)
                throw new InvalidOperationException($"Ocean material '{oceanMaterial.name}' needs a positive shore wash period.");

            _size = new Vector2Int(heights.Width, heights.Height);
            _inlandDistances = inlandDistances;
            if (!surfLoop) _noise = CreateNoise();
            _source = GetComponent<AudioSource>();
            _source.playOnAwake = false;
            _source.clip = surfLoop ? surfLoop : _noise;
            _source.loop = true;
            _source.volume = 0;
            _source.outputAudioMixerGroup = MMSoundManager.Current.settingsSo.SfxAudioMixerGroup;
            _source.Play();
        }

        private void LateUpdate()
        {
            var player = _characters.MainCharacter;
            var coastGain = 0f;
            if (player && player.IsInLocation)
            {
                var position = (Vector2)(player.transform.position - transform.position) * LowResCamera.PixelsPerUnit;
                var x = Mathf.Clamp(Mathf.FloorToInt(position.x), 0, _size.x - 1);
                var y = Mathf.Clamp(Mathf.FloorToInt(position.y), 0, _size.y - 1);
                coastGain = 1 - Mathf.SmoothStep(0, 1, _inlandDistances[y * _size.x + x] / AudibleRange);
            }

            // Keep some wash between crests. Both the noise loop and the swell phase continue inland at zero gain.
            var intensity = _oceanMaterial.GetFloat(BreakerIntensity);
            var cycle = Mathf.Repeat(Time.time / _period, 1 + intensity);
            var swell = Mathf.SmoothStep(0, 1, Mathf.InverseLerp(0.14f, 0.53f, cycle))
                * Mathf.SmoothStep(1, 0, Mathf.InverseLerp(0.53f, 1, cycle));
            var target = PeakVolume * Mathf.Lerp(0.45f - 0.2f * intensity, 1 + 0.4f * intensity, swell) * coastGain;
            _source.volume = Mathf.MoveTowards(_source.volume, target, PeakVolume * Time.unscaledDeltaTime / 0.25f);
        }

        private void OnDestroy() => Destroy(_noise);

        private static AudioClip CreateNoise()
        {
            const int rate = 24000;
            const int overlap = rate / 10;
            var samples = new float[rate * 6];
            var random = new System.Random(1743);
            float hiss = 0, body = 0, drift = 0;
            float Sample()
            {
                var white = (float)random.NextDouble() * 2 - 1;
                hiss += 0.26f * (white - hiss);
                body += 0.028f * (white - body);
                drift += 0.0015f * (body - drift);
                return 0.55f * hiss + 1.3f * (body - drift);
            }

            // Crossfade the continued tail into the head so the loop has no hard seam.
            for (var i = 0; i < samples.Length; i++) samples[i] = Sample();
            for (var i = 0; i < overlap; i++) samples[i] = Mathf.Lerp(Sample(), samples[i], i / (float)overlap);
            var clip = AudioClip.Create("Island surf noise", samples.Length, 1, rate, false);
            clip.SetData(samples, 0);
            return clip;
        }
    }
}
