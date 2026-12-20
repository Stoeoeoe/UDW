using UnityEngine;

namespace Core.World
{
    /// <summary>Builds physical terrain in map coordinates, with height along negative Z.</summary>
    public static class TerrainCollision
    {
        /// <summary>Adds the house's authored footprint, extending from its ground level to its eaves.</summary>
        public static BoxCollider CreateHouse(Transform parent, HouseSpec house, int level)
        {
            var footprint = house.Footprint;
            return Box(parent, "House collision", new Vector3(footprint.center.x, footprint.center.y,
                -level - house.wallRows * 0.5f), new Vector3(footprint.width, footprint.height, house.wallRows));
        }

        /// <summary>Extrudes the same cells blocked by navigation to their baked exterior heights.</summary>
        internal static void CreateBuilding(Transform parent, TerrainMap.StandingBuilding standing)
        {
            var placed = standing.Placed;
            var building = placed.building;
            const int resolution = BakedBuilding.TexelsPerTile;
            var width = building.HeightsWidth;
            var rows = building.Heights.Count / width;
            foreach (var tile in standing.Blocked)
            {
                var corner = (tile - placed.origin) * resolution - building.HeightsCorner;
                float height = 0;
                for (var y = Mathf.Max(corner.y, 0); y < Mathf.Min(corner.y + resolution, rows); y++)
                for (var x = Mathf.Max(corner.x, 0); x < Mathf.Min(corner.x + resolution, width); x++)
                    height = Mathf.Max(height, building.Heights[y * width + x]);
                if (height <= 0)
                    throw new System.InvalidOperationException(
                        $"Building '{placed.instanceId}' has no baked height over blocked tile {tile}.");
                Box(parent, $"Building collision {placed.instanceId} {tile}",
                    new Vector3(tile.x + 0.5f, tile.y + 0.5f, -standing.Level - height * 0.5f),
                    new Vector3(1, 1, height));
            }
        }

        /// <summary>Adds four boundary walls outside the map. Heights are expressed as elevations above the map plane.</summary>
        public static void CreateBoundary(Transform parent, WorldMaps maps, float bottom, float top)
        {
            const float thickness = 1f;
            float middle = -(bottom + top) * 0.5f, height = top - bottom;
            Box(parent, "West boundary", new Vector3(-thickness * 0.5f, maps.Height * 0.5f, middle),
                new Vector3(thickness, maps.Height + 2 * thickness, height));
            Box(parent, "East boundary", new Vector3(maps.Width + thickness * 0.5f, maps.Height * 0.5f, middle),
                new Vector3(thickness, maps.Height + 2 * thickness, height));
            Box(parent, "South boundary", new Vector3(maps.Width * 0.5f, -thickness * 0.5f, middle),
                new Vector3(maps.Width, thickness, height));
            Box(parent, "North boundary", new Vector3(maps.Width * 0.5f, maps.Height + thickness * 0.5f, middle),
                new Vector3(maps.Width, thickness, height));
        }

        private static BoxCollider Box(Transform parent, string name, Vector3 center, Vector3 size)
        {
            var obj = new GameObject(name);
            obj.transform.SetParent(parent, false);
            var collider = obj.AddComponent<BoxCollider>();
            collider.center = center;
            collider.size = size;
            return collider;
        }
    }
}
