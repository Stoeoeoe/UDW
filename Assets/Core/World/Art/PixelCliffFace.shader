// The solid pixels of a painted cliff: its face, lip and stones. They write depth, so characters and things sort against
// them. PixelCliffShade draws the translucent rest of the same mesh.
Shader "World/CliffFace"
{
    Properties
    {
        [NoScaleOffset] _MainTex ("Colour", 2D) = "white" {}
        [NoScaleOffset] _NormalTex ("Normals (east, north, up)", 2D) = "gray" {}
    }

    SubShader
    {
        Tags { "RenderType" = "TransparentCutout" "RenderPipeline" = "UniversalPipeline" "Queue" = "AlphaTest" }
        Cull Off

        Pass
        {
            Name "PixelCliffFace"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex Vertex
            #pragma fragment Fragment
            #include "CliffArt.hlsl"

            half4 Fragment(Varyings input) : SV_Target
            {
                half4 color = PixelLoad(_MainTex, input.uv);
                clip(color.a - 0.999);
                return half4(CliffLit(color.rgb, input), 1);
            }
            ENDHLSL
        }
    }
}
