// Shared stepped lighting for the pixel world. PixelWorldLook sets these globals.
// Light never varies smoothly: a texel is lit, turned away from the sun, or in a cast shadow, and the two darker
// steps multiply its color by a fixed cool tint.
#ifndef PIXEL_WORLD_INCLUDED
#define PIXEL_WORLD_INCLUDED

TEXTURE2D(_PixelShadowMap);    // baked terrain shadows on tile tops, 16 texels per tile
TEXTURE2D(_PixelLevelMap);     // terrain level per tile
TEXTURE2D(_PixelOccluderMap);  // proxy bottom (r) and top (g) height, 16 texels per tile
float4 _PixelShadowMarch;      // xy: shadow reach per level, z: highest point, w: march step in levels
float4 _PixelSunDirection;     // direction towards the sun
half4 _PixelAwayTint;          // faces turned away from the sun
half4 _PixelShadowTint;        // tops inside a cast shadow
float4 _PixelWorldOrigin;      // xy: world position of the maps' south-west corner

bool PixelInCastShadow(float2 positionWS)
{
    float2 map = positionWS - _PixelWorldOrigin.xy;
    return LOAD_TEXTURE2D(_PixelShadowMap, int2(floor(map * 16))).r > 0.5;
}

// Whether terrain or a proxy fills the given height at a ground point (in world space).
bool PixelBlocked(float2 ground, float height)
{
    float2 map = ground - _PixelWorldOrigin.xy;
    if (LOAD_TEXTURE2D(_PixelLevelMap, int2(floor(map))).r * 255 > height + 0.001) return true;
    float2 occluder = LOAD_TEXTURE2D(_PixelOccluderMap, int2(floor(map * 16))).rg;
    return height > occluder.x && height < occluder.y;
}

// Whether a point anywhere above the terrain is shadowed: marches towards the sun over the level map and the occluder
// field until the ray rises above everything. Used for upright sprites, whose texels stand at different heights.
bool PixelInShadowAt(float3 positionWS)
{
    float height = -positionWS.z;
    float step = _PixelShadowMarch.w;
    if (step <= 0) return false;
    [loop]
    for (float rise = step; rise < _PixelShadowMarch.z - height; rise += step)
    {
        if (PixelBlocked(positionWS.xy - _PixelShadowMarch.xy * rise, height + rise))
            return true;
    }
    return false;
}

// Loads the texel of a texture at a UV without filtering.
float4 PixelLoad(Texture2D source, float2 uv)
{
    uint width, height;
    source.GetDimensions(width, height);
    return LOAD_TEXTURE2D(source, int2(floor(uv * float2(width, height))));
}

#endif
