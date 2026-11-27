namespace Core.Tile
{
    public enum TerrainType
    {
        Invalid,
        Dirt,
        Sand,
        Water,
        Grass,
        // 5 is still stored by the FarmLand terrain data asset.
        Stone = 6,
        Gravel = 7,
        Cobblestone = 8,
    }
}
