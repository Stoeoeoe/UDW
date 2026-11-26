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
        [Tooltip("Tile material; its texture must be the tileset's sprite sheet.")]
        [SerializeField] private Material tileMaterial;
        [Tooltip("Cliff material; its texture holds the cliff top tile on the left and the body tile on the right.")]
        [SerializeField] private Material cliffMaterial;

        [Tooltip("Camera speed in tiles per second.")]
        [SerializeField, Min(0)] private float panSpeed = 8;

        private Vector2 _focus;

        private void Start()
        {
            if (!pixelCamera || !tileset || !tileMaterial || !cliffMaterial)
                throw new InvalidOperationException("The pixel world proof of concept needs its camera, tileset and materials.");

            var maps = _generator.Generate(generation);
            var uvs = new TerrainTileUvs(
                grassTiles.Select(TileUv).ToArray(),
                dirtTiles.Select(TileUv).ToArray(),
                new Rect(0, 0, 0.5f, 1),
                new Rect(0.5f, 0, 0.5f, 1));

            var terrain = new GameObject("Generated terrain", typeof(MeshFilter), typeof(MeshRenderer));
            terrain.GetComponent<MeshFilter>().sharedMesh = TerrainMeshBuilder.Build(maps, uvs);
            terrain.GetComponent<MeshRenderer>().sharedMaterials = new[] { tileMaterial, cliffMaterial };

            _focus = new Vector2(maps.Width, maps.Height) * 0.5f;
            pixelCamera.Focus = _focus;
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

        private Rect TileUv(int index)
        {
            if (!tileset.TryGetTile(index, out var tile) || !tile.sprite)
                throw new InvalidOperationException($"Tileset '{tileset.TilesetId}' has no sprite for tile {index}.");
            var texture = tile.sprite.texture;
            if (texture != tileMaterial.mainTexture)
                throw new InvalidOperationException($"The tile material must use the sprite sheet '{texture.name}' of tile {index}.");
            var rect = tile.sprite.textureRect;
            return new Rect(rect.x / texture.width, rect.y / texture.height, rect.width / texture.width, rect.height / texture.height);
        }
    }
}
