using System.Collections.Generic;
using Core.World;
using UnityEngine;

namespace Core.Tile.TileHighlight
{
    public class TileHighlighter : MonoBehaviour
    {
        [SerializeField] protected GameObject _tileHighlightPrefab;
        
        private List<GameObject> _highlights = new();
        private List<TileData> _tiles;

        private void Awake()
        {
            enabled = false;
        }

        private void OnDisable()
        {
            foreach (GameObject child in _highlights)
            {
                Destroy(child);
            }
        }

        public void SetTiles(List<TileData> tiles)
        {
            _tiles = tiles;
            foreach (var tile in _tiles)
            {
                var highlight = Instantiate(_tileHighlightPrefab, transform, false);
                var position = (Vector3)tile.WorldPosition;
                // On ground with heights the highlight lies on the tile's top where the scenery draws it (the ground's
                // origin), pulled towards the camera along (0, -1, -1), which keeps its place on screen but draws it over
                // the ground, and takes the world's sprite material, which the 3D view draws.
                if (GroundSurface.Current is { } ground)
                {
                    foreach (var sprite in highlight.GetComponentsInChildren<SpriteRenderer>(true))
                        sprite.sharedMaterial = ground.SpriteMaterial;
                    const float pull = 0.05f;
                    position += (Vector3)ground.Origin;
                    position.y -= pull;
                    position.z = -ground.Heights.GroundHeight(tile.Coordinates + new Vector2(0.5f, 0.5f)) - pull;
                }
                highlight.transform.position = position;
                // highlight.transform.localPosition = Vector3.zero;
                _highlights.Add(highlight);
            }
        }

        public void Hide()
        {
            enabled = false;
        }

        public void Show()
        {
            enabled = true;
        }
    }
}