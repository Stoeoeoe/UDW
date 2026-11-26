// Shared palette lighting for the pixel world. PixelWorldLook sets these globals.
#ifndef PIXEL_WORLD_INCLUDED
#define PIXEL_WORLD_INCLUDED

TEXTURE2D(_PixelPalette);      // rows are ramps from the top, shades dark to light
TEXTURE2D(_PixelShadowMap);    // baked terrain shadows, 16 texels per tile
float4 _PixelSunDirection;     // direction towards the sun

// Reads a ramp and shade stored as bytes in the red and green channels.
int2 PixelRampShade(float4 indexTexel)
{
    float2 index = indexTexel.rg * 255 + 0.5;
    return int2((int)index.y, (int)index.x);
}

bool PixelInCastShadow(float2 positionWS)
{
    return LOAD_TEXTURE2D(_PixelShadowMap, int2(floor(positionWS * 16))).r > 0.5;
}

half4 PixelPaletteColor(int ramp, int shade)
{
    uint width, height;
    _PixelPalette.GetDimensions(width, height);
    shade = clamp(shade, 0, (int)width - 1);
    return LOAD_TEXTURE2D(_PixelPalette, int2(shade, (int)height - 1 - ramp));
}

// Loads the texel of a point-sampled texture at a UV without filtering.
float4 PixelLoad(Texture2D source, float2 uv)
{
    uint width, height;
    source.GetDimensions(width, height);
    return LOAD_TEXTURE2D(source, int2(floor(uv * float2(width, height))));
}

#endif
