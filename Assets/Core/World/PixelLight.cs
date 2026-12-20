using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Core.World
{
    /// <summary>
    /// A local light, such as a torch, for the World shaders: four hard bands of <see cref="color"/>, from full strength at
    /// the source down to a quarter at the <see cref="radius"/>, measured in 3D from a point <see cref="height"/> tiles
    /// above the object (height runs along -z). The shaders fray the band edges, flicker it and let its radius breathe. It reaches through walls and cliffs. Its strength follows how dark the
    /// time of day is, so it shows at night and not at noon.
    /// </summary>
    [ExecuteAlways]
    public sealed class PixelLight : MonoBehaviour
    {
        /// <summary>How many lights the shaders take at once: those nearest the camera.</summary>
        public const int MaxShown = 32;

        [SerializeField] private Color color = new(1f, 0.75f, 0.45f);
        [SerializeField, Min(0.1f)] private float radius = 3;
        [SerializeField, Min(0)] private float height = 1;

        private static readonly List<PixelLight> Enabled = new();
        private static readonly Vector4[] Positions = new Vector4[MaxShown];
        private static readonly Vector4[] Colors = new Vector4[MaxShown];
        private static readonly List<PixelLight> Nearest = new();
        private static readonly int PositionsId = Shader.PropertyToID("_PixelLightPositions");
        private static readonly int ColorsId = Shader.PropertyToID("_PixelLightColors");
        private static readonly int CountId = Shader.PropertyToID("_PixelLightCount");

        public void Configure(Color lightColor, float lightRadius, float lightHeight)
        {
            color = lightColor;
            radius = lightRadius;
            height = lightHeight;
        }

        /// <summary>Where the light shines from, in world space.</summary>
        public Vector3 Source => transform.position + new Vector3(0, 0, -height);

        private void OnEnable() => Enabled.Add(this);

        private void OnDisable() => Enabled.Remove(this);

        [RuntimeInitializeOnLoadMethod]
#if UNITY_EDITOR
        [UnityEditor.InitializeOnLoadMethod]
#endif
        private static void Register()
        {
            RenderPipelineManager.beginCameraRendering -= Publish;
            RenderPipelineManager.beginCameraRendering += Publish;
        }

        /// <summary>Gives the shaders the lights nearest the camera about to draw.</summary>
        private static void Publish(ScriptableRenderContext context, UnityEngine.Camera camera)
        {
            var focus = (Vector2)camera.transform.position;
            Nearest.Clear();
            Nearest.AddRange(Enabled);
            if (Nearest.Count > MaxShown)
                Nearest.Sort((a, b) => ((Vector2)a.transform.position - focus).sqrMagnitude
                    .CompareTo(((Vector2)b.transform.position - focus).sqrMagnitude));
            var count = Mathf.Min(Nearest.Count, MaxShown);
            for (var i = 0; i < count; i++)
            {
                var light = Nearest[i];
                var source = light.Source;
                Positions[i] = new Vector4(source.x, source.y, source.z, light.radius);
                Colors[i] = light.color.linear;
            }
            Shader.SetGlobalVectorArray(PositionsId, Positions);
            Shader.SetGlobalVectorArray(ColorsId, Colors);
            Shader.SetGlobalFloat(CountId, count);
        }
    }
}
