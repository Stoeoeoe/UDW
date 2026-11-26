using System;
using System.Linq;
using Core.Tile.Vulcanus;
using UnityEngine;
using UnityEngine.InputSystem;
using VContainer;

namespace Core.PixelWorld
{
    /// <summary>Proof of concept: generates a world from noise maps, builds its terrain and pans the camera with WASD.</summary>
    public sealed class PixelWorldPoc : MonoBehaviour
    {
        [Inject] private WorldMapGenerator _generator;

        [SerializeField] private PixelWorldCamera pixelCamera;

        [SerializeField] private WorldGenerationSettings generation = new()
        {
            seed = 1, width = 96, height = 96, levels = 4, hillSize = 28,
            pathCellSize = 14, pathWidth = 0.08f, patchSize = 6, patchAmount = 0.15f,
        };

        [Header("Tiles")]
        [SerializeField] private VulcanusTilesetAsset tileset;
        [SerializeField] private int[] grassTiles = { 50, 112, 144 };
        [SerializeField] private int[] dirtTiles = { 16 };
        [Tooltip("Readable cliff tiles in palette colors: the top tile on the left, the body tile on the right.")]
        [SerializeField] private Texture2D cliffTiles;

        [Header("Look")]
        [Tooltip("Readable palette: one ramp per row, shades from dark to light.")]
        [SerializeField] private Texture2D palette;
        [Tooltip("Material with the PixelWorld/RampTerrain shader; textures are assigned at runtime.")]
        [SerializeField] private Material terrainMaterial;
        [Tooltip("How far, in tiles, a shadow reaches per level of height. South-east by default, from a north-west sun.")]
        [SerializeField] private Vector2 shadowPerLevel = new(0.5f, -0.5f);

        [Tooltip("Camera speed in tiles per second.")]
        [SerializeField, Min(0)] private float panSpeed = 8;

        private Vector2 _focus;
        private Material _material;
        private Texture2D _atlas;
        private Texture2D _shadows;

        private void Start()
        {
            if (!pixelCamera || !tileset || !cliffTiles || !palette || !terrainMaterial)
                throw new InvalidOperationException("The pixel world proof of concept needs its camera, tiles, palette and material.");

            var maps = _generator.Generate(generation);
            var colors = new PixelPalette(palette);
            var sources = grassTiles.Concat(dirtTiles).Select(TileSource)
                .Append(new TileSource(cliffTiles, new RectInt(0, 0, 16, 16)))
                .Append(new TileSource(cliffTiles, new RectInt(16, 0, 16, 16)))
                .ToArray();
            _atlas = TerrainAtlasBuilder.Build(colors, sources, out var rects);
            var uvs = new TerrainTileUvs(
                rects[..grassTiles.Length],
                rects[grassTiles.Length..(grassTiles.Length + dirtTiles.Length)],
                rects[^2], rects[^1]);
            _shadows = TerrainShadowBaker.Bake(maps, shadowPerLevel);

            _material = new Material(terrainMaterial);
            _material.SetTexture("_IndexMap", _atlas);
            _material.SetTexture("_Palette", colors.Texture);
            _material.SetTexture("_ShadowMap", _shadows);
            _material.SetVector("_SunDirection", -new Vector3(shadowPerLevel.x, shadowPerLevel.y, 1).normalized);

            var terrain = new GameObject("Generated terrain", typeof(MeshFilter), typeof(MeshRenderer));
            terrain.GetComponent<MeshFilter>().sharedMesh = TerrainMeshBuilder.Build(maps, uvs);
            terrain.GetComponent<MeshRenderer>().sharedMaterial = _material;

            _focus = new Vector2(maps.Width, maps.Height) * 0.5f;
            pixelCamera.Focus = _focus;
        }

        private void OnDestroy()
        {
            Destroy(_material);
            Destroy(_atlas);
            Destroy(_shadows);
        }

        private void Update()
        {
            var keyboard = Keyboard.current;
            if (keyboard == null) return;
            var direction = new Vector2(
                (keyboard.dKey.isPressed ? 1 : 0) - (keyboard.aKey.isPressed ? 1 : 0),
                (keyboard.wKey.isPressed ? 1 : 0) - (keyboard.sKey.isPressed ? 1 : 0));
            _focus += direction.normalized * (panSpeed * Time.deltaTime);
            pixelCamera.Focus = _focus;
        }

        private TileSource TileSource(int index)
        {
            if (!tileset.TryGetTile(index, out var tile) || !tile.sprite)
                throw new InvalidOperationException($"Tileset '{tileset.TilesetId}' has no sprite for tile {index}.");
            var rect = tile.sprite.textureRect;
            return new TileSource(tile.sprite.texture, new RectInt((int)rect.x, (int)rect.y, (int)rect.width, (int)rect.height));
        }
    }
}
